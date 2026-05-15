import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException
} from "@nestjs/common";
import { and, eq, ne } from "drizzle-orm";
import * as semver from "semver";
import { DatabaseService } from "../../database/database.service";
import { appDefinitions, appInstallations, appPermissions, appVersions } from "../../database/schema";
import { ACTOR_TYPE, APP_INSTALLATION_STATUS, APP_VERSION_STATUS } from "../../database/schema/enums";
import { AppManifestService } from "../app-manifest/app-manifest.service";
import { buildLifecycleAuditMetadata } from "../audit/audit-log-builders";
import { AuditService } from "../audit/audit.service";
import { AUDIT_ACTION, AUDIT_TARGET_TYPE } from "../audit/audit.types";
import { ServiceTokensService } from "../service-tokens/service-tokens.service";
import type { AppManifest } from "../app-manifest/app-manifest.types";
import type { AppLifecycleResult, AppUpdateResult, InstalledAppView, PermissionDiff } from "./app-installations.types";

interface AppDefinitionRow {
  id: string;
  appId: string;
  name: string;
  publisher: string;
  isCore: boolean;
}

interface AppVersionRow {
  id: string;
  appDefinitionId: string;
  version: string;
  manifestUrl: string;
  packageUrl: string | null;
  checksum: string | null;
  baseUrl: string;
  healthPath: string;
  manifestJson: unknown;
}

interface AppInstallationRow {
  id: string;
  userId: string;
  appDefinitionId: string;
  appVersionId: string;
  status: string;
  installedAt: Date;
  updatedAt: Date;
  uninstalledAt: Date | null;
}

interface ActiveInstallationRow extends AppInstallationRow {
  definition: AppDefinitionRow;
  version: AppVersionRow;
}

interface ChecksumParts {
  algorithm: "sha256";
  hex: string;
}

@Injectable()
export class AppInstallationsService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly appManifestService: AppManifestService,
    private readonly auditService: AuditService,
    private readonly serviceTokensService: ServiceTokensService
  ) {}

  async listInstalledApps(userId: string): Promise<InstalledAppView[]> {
    const rows = await this.databaseService.db
      .select({
        id: appInstallations.id,
        userId: appInstallations.userId,
        appDefinitionId: appDefinitions.id,
        appVersionId: appVersions.id,
        appId: appDefinitions.appId,
        name: appDefinitions.name,
        publisher: appDefinitions.publisher,
        isCore: appDefinitions.isCore,
        status: appInstallations.status,
        version: appVersions.version,
        installedAt: appInstallations.installedAt,
        updatedAt: appInstallations.updatedAt,
        uninstalledAt: appInstallations.uninstalledAt
      })
      .from(appInstallations)
      .innerJoin(appDefinitions, eq(appInstallations.appDefinitionId, appDefinitions.id))
      .innerJoin(appVersions, eq(appInstallations.appVersionId, appVersions.id))
      .where(
        and(
          eq(appInstallations.userId, userId),
          ne(appInstallations.status, APP_INSTALLATION_STATUS.UNINSTALLED)
        )
      );

    const views = await Promise.all(
      rows.map(async (row) => {
        const latestVersion = await this.resolveLatestAvailableVersion(row.appDefinitionId);
        return this.toInstalledAppView({
          installation: {
            id: row.id,
            userId: row.userId,
            appDefinitionId: row.appDefinitionId,
            appVersionId: row.appVersionId,
            status: row.status,
            installedAt: row.installedAt,
            updatedAt: row.updatedAt,
            uninstalledAt: row.uninstalledAt
          },
          definition: {
            id: row.appDefinitionId,
            appId: row.appId,
            name: row.name,
            publisher: row.publisher,
            isCore: row.isCore
          },
          version: { version: row.version },
          latestVersion: latestVersion.version
        });
      })
    );

    return views.sort((left, right) => left.appId.localeCompare(right.appId));
  }

  async install(userId: string, appId: string, requestedVersion?: string): Promise<AppLifecycleResult> {
    const definition = await this.getDefinition(appId);
    const version = await this.resolveVersion(definition.id, requestedVersion);
    this.validatePersistedManifest(version, appId);
    await this.verifyChecksum(version);
    await this.verifyHealthcheck(version);

    const installation = await this.databaseService.transaction(async (tx) => {
      const existing = await this.getInstallation(userId, definition.id);

      if (existing?.status === APP_INSTALLATION_STATUS.INSTALLED) {
        throw new ConflictException("App is already installed");
      }

      if (existing) {
        const [updated] = await tx
          .update(appInstallations)
          .set({
            appVersionId: version.id,
            status: APP_INSTALLATION_STATUS.INSTALLED,
            installedAt: new Date(),
            updatedAt: new Date(),
            uninstalledAt: null
          })
          .where(eq(appInstallations.id, existing.id))
          .returning();

        if (!updated) {
          throw new Error("Failed to reactivate app installation");
        }

        await this.recordLifecycleAudit(tx, userId, AUDIT_ACTION.APP_INSTALL, updated.id, buildLifecycleAuditMetadata({
          appId,
          version: version.version,
          reactivated: true
        }));

        return updated;
      }

      const [created] = await tx
        .insert(appInstallations)
        .values({
          userId,
          appDefinitionId: definition.id,
          appVersionId: version.id,
          status: APP_INSTALLATION_STATUS.INSTALLED
        })
        .returning();

      if (!created) {
        throw new Error("Failed to create app installation");
      }

      await this.recordLifecycleAudit(tx, userId, AUDIT_ACTION.APP_INSTALL, created.id, buildLifecycleAuditMetadata({
        appId,
        version: version.version,
        reactivated: false
      }));

      return created;
    });

    const latestVersion = await this.resolveLatestAvailableVersion(definition.id);
    return {
      installation: this.toInstalledAppView({ installation, definition, version, latestVersion: latestVersion.version })
    };
  }

  async update(userId: string, appId: string, requestedVersion?: string): Promise<AppUpdateResult> {
    const activeInstallation = await this.getActiveInstallation(userId, appId);
    const targetVersion = requestedVersion
      ? await this.resolveVersion(activeInstallation.definition.id, requestedVersion)
      : await this.resolveLatestAvailableVersion(activeInstallation.definition.id);

    if (semver.lte(targetVersion.version, activeInstallation.version.version)) {
      throw new ConflictException("No update available");
    }

    this.validatePersistedManifest(targetVersion, appId);
    await this.verifyChecksum(targetVersion);
    await this.verifyHealthcheck(targetVersion);

    const permissionDiff = await this.getPermissionDiff(activeInstallation.version.id, targetVersion.id);

    const installation = await this.databaseService.transaction(async (tx) => {
      const [updated] = await tx
        .update(appInstallations)
        .set({ appVersionId: targetVersion.id, updatedAt: new Date() })
        .where(eq(appInstallations.id, activeInstallation.id))
        .returning();

      if (!updated) {
        throw new Error("Failed to update app installation");
      }

      await this.recordLifecycleAudit(tx, userId, AUDIT_ACTION.APP_UPDATE, updated.id, buildLifecycleAuditMetadata({
        appId,
        fromVersion: activeInstallation.version.version,
        toVersion: targetVersion.version,
        permissionDiff
      }));

      return updated;
    });

    const latestVersion = await this.resolveLatestAvailableVersion(activeInstallation.definition.id);

    return {
      installation: this.toInstalledAppView({
        installation,
        definition: activeInstallation.definition,
        version: targetVersion,
        latestVersion: latestVersion.version
      }),
      permissionDiff
    };
  }

  async reinstall(userId: string, appId: string, requestedVersion?: string): Promise<AppLifecycleResult> {
    const activeInstallation = await this.getActiveInstallation(userId, appId);
    const targetVersion = requestedVersion
      ? await this.resolveVersion(activeInstallation.definition.id, requestedVersion)
      : await this.resolveVersion(activeInstallation.definition.id, activeInstallation.version.version);

    this.validatePersistedManifest(targetVersion, appId);
    await this.verifyChecksum(targetVersion);
    await this.verifyHealthcheck(targetVersion);

    const installation = await this.databaseService.transaction(async (tx) => {
      const [updated] = await tx
        .update(appInstallations)
        .set({
          appVersionId: targetVersion.id,
          status: APP_INSTALLATION_STATUS.INSTALLED,
          updatedAt: new Date(),
          uninstalledAt: null
        })
        .where(eq(appInstallations.id, activeInstallation.id))
        .returning();

      if (!updated) {
        throw new Error("Failed to reinstall app");
      }

      await this.recordLifecycleAudit(tx, userId, AUDIT_ACTION.APP_REINSTALL, updated.id, buildLifecycleAuditMetadata({
        appId,
        fromVersion: activeInstallation.version.version,
        toVersion: targetVersion.version,
        dataPreserved: true
      }));

      return updated;
    });

    const latestVersion = await this.resolveLatestAvailableVersion(activeInstallation.definition.id);

    return {
      installation: this.toInstalledAppView({
        installation,
        definition: activeInstallation.definition,
        version: targetVersion,
        latestVersion: latestVersion.version
      })
    };
  }

  async uninstall(userId: string, appId: string): Promise<AppLifecycleResult> {
    const activeInstallation = await this.getActiveInstallation(userId, appId);

    if (activeInstallation.definition.isCore) {
      throw new ForbiddenException("Core apps cannot be uninstalled");
    }

    const installation = await this.databaseService.transaction(async (tx) => {
      const [updated] = await tx
        .update(appInstallations)
        .set({
          status: APP_INSTALLATION_STATUS.UNINSTALLED,
          updatedAt: new Date(),
          uninstalledAt: new Date()
        })
        .where(eq(appInstallations.id, activeInstallation.id))
        .returning();

      if (!updated) {
        throw new Error("Failed to uninstall app");
      }

      const serviceTokenRevocation = await this.serviceTokensService.revokeForAppIfNoActiveInstallations(
        activeInstallation.definition.id,
        tx
      );

      await this.recordLifecycleAudit(tx, userId, AUDIT_ACTION.APP_UNINSTALL, updated.id, buildLifecycleAuditMetadata({
        appId,
        version: activeInstallation.version.version,
        dataPreserved: true,
        serviceTokensRevoked: serviceTokenRevocation.revoked,
        serviceTokensRevokedCount: serviceTokenRevocation.revokedCount,
        activeInstallationsRemaining: serviceTokenRevocation.activeInstallationsRemaining
      }));

      return updated;
    });

    const latestVersion = await this.resolveLatestAvailableVersion(activeInstallation.definition.id);

    return {
      installation: this.toInstalledAppView({
        installation,
        definition: activeInstallation.definition,
        version: activeInstallation.version,
        latestVersion: latestVersion.version
      })
    };
  }

  private async getDefinition(appId: string): Promise<AppDefinitionRow> {
    const [definition] = await this.databaseService.db
      .select({
        id: appDefinitions.id,
        appId: appDefinitions.appId,
        name: appDefinitions.name,
        publisher: appDefinitions.publisher,
        isCore: appDefinitions.isCore
      })
      .from(appDefinitions)
      .where(eq(appDefinitions.appId, appId));

    if (!definition) {
      throw new NotFoundException("App not found");
    }

    return definition;
  }

  private async getInstallation(userId: string, appDefinitionId: string): Promise<AppInstallationRow | undefined> {
    const [installation] = await this.databaseService.db
      .select()
      .from(appInstallations)
      .where(
        and(eq(appInstallations.userId, userId), eq(appInstallations.appDefinitionId, appDefinitionId))
      );

    return installation;
  }

  private async getActiveInstallation(userId: string, appId: string): Promise<ActiveInstallationRow> {
    const [row] = await this.databaseService.db
      .select({
        id: appInstallations.id,
        userId: appInstallations.userId,
        appDefinitionId: appInstallations.appDefinitionId,
        appVersionId: appInstallations.appVersionId,
        status: appInstallations.status,
        installedAt: appInstallations.installedAt,
        updatedAt: appInstallations.updatedAt,
        uninstalledAt: appInstallations.uninstalledAt,
        definitionId: appDefinitions.id,
        appId: appDefinitions.appId,
        name: appDefinitions.name,
        publisher: appDefinitions.publisher,
        isCore: appDefinitions.isCore,
        versionId: appVersions.id,
        versionAppDefinitionId: appVersions.appDefinitionId,
        version: appVersions.version,
        manifestUrl: appVersions.manifestUrl,
        packageUrl: appVersions.packageUrl,
        checksum: appVersions.checksum,
        baseUrl: appVersions.baseUrl,
        healthPath: appVersions.healthPath,
        manifestJson: appVersions.manifestJson
      })
      .from(appInstallations)
      .innerJoin(appDefinitions, eq(appInstallations.appDefinitionId, appDefinitions.id))
      .innerJoin(appVersions, eq(appInstallations.appVersionId, appVersions.id))
      .where(
        and(
          eq(appInstallations.userId, userId),
          eq(appDefinitions.appId, appId),
          eq(appInstallations.status, APP_INSTALLATION_STATUS.INSTALLED)
        )
      );

    if (!row) {
      throw new NotFoundException("Installed app not found");
    }

    return {
      id: row.id,
      userId: row.userId,
      appDefinitionId: row.appDefinitionId,
      appVersionId: row.appVersionId,
      status: row.status,
      installedAt: row.installedAt,
      updatedAt: row.updatedAt,
      uninstalledAt: row.uninstalledAt,
      definition: {
        id: row.definitionId,
        appId: row.appId,
        name: row.name,
        publisher: row.publisher,
        isCore: row.isCore
      },
      version: {
        id: row.versionId,
        appDefinitionId: row.versionAppDefinitionId,
        version: row.version,
        manifestUrl: row.manifestUrl,
        packageUrl: row.packageUrl,
        checksum: row.checksum,
        baseUrl: row.baseUrl,
        healthPath: row.healthPath,
        manifestJson: row.manifestJson
      }
    };
  }

  private async resolveVersion(appDefinitionId: string, requestedVersion?: string): Promise<AppVersionRow> {
    if (requestedVersion && !semver.valid(requestedVersion)) {
      throw new BadRequestException("Requested version must be valid semver");
    }

    const versions = await this.getAvailableVersions(appDefinitionId);
    const version = requestedVersion
      ? versions.find((candidate) => candidate.version === requestedVersion)
      : versions[0];

    if (!version) {
      throw new NotFoundException("App version not found");
    }

    return version;
  }

  private async resolveLatestAvailableVersion(appDefinitionId: string): Promise<AppVersionRow> {
    const latestVersion = (await this.getAvailableVersions(appDefinitionId))[0];

    if (!latestVersion) {
      throw new NotFoundException("No available app version found");
    }

    return latestVersion;
  }

  private async getAvailableVersions(appDefinitionId: string): Promise<AppVersionRow[]> {
    const versions = await this.databaseService.db
      .select({
        id: appVersions.id,
        appDefinitionId: appVersions.appDefinitionId,
        version: appVersions.version,
        manifestUrl: appVersions.manifestUrl,
        packageUrl: appVersions.packageUrl,
        checksum: appVersions.checksum,
        baseUrl: appVersions.baseUrl,
        healthPath: appVersions.healthPath,
        manifestJson: appVersions.manifestJson
      })
      .from(appVersions)
      .where(
        and(
          eq(appVersions.appDefinitionId, appDefinitionId),
          eq(appVersions.status, APP_VERSION_STATUS.AVAILABLE)
        )
      );

    return versions.sort((left, right) => semver.rcompare(left.version, right.version));
  }

  private validatePersistedManifest(version: AppVersionRow, appId: string): AppManifest {
    const manifest = this.appManifestService.validate(version.manifestJson);

    if (manifest.id !== appId || manifest.version !== version.version) {
      throw new BadRequestException("Persisted manifest does not match app version metadata");
    }

    return manifest;
  }

  private async verifyHealthcheck(version: AppVersionRow): Promise<void> {
    const healthUrl = new URL(version.healthPath, version.baseUrl).toString();

    try {
      const response = await fetch(healthUrl, { signal: AbortSignal.timeout(5_000) });
      if (!response.ok) {
        throw new ServiceUnavailableException("App healthcheck failed");
      }
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        throw error;
      }
      throw new ServiceUnavailableException("App healthcheck failed");
    }
  }

  private async verifyChecksum(version: AppVersionRow): Promise<void> {
    if (!version.checksum) {
      return;
    }

    if (!version.packageUrl) {
      throw new BadRequestException("App version checksum requires packageUrl");
    }

    const expected = this.parseChecksum(version.checksum);
    const bytes = await this.readPackageBytes(version.packageUrl);
    const actual = createHash(expected.algorithm).update(bytes).digest("hex");

    if (actual !== expected.hex) {
      throw new BadRequestException("App package checksum mismatch");
    }
  }

  private parseChecksum(checksum: string): ChecksumParts {
    const normalized = checksum.startsWith("sha256:") ? checksum.slice("sha256:".length) : checksum;

    if (!/^[a-f0-9]{64}$/i.test(normalized)) {
      throw new BadRequestException("App package checksum must be sha256:<hex> or plain sha256 hex");
    }

    return { algorithm: "sha256", hex: normalized.toLowerCase() };
  }

  private async readPackageBytes(packageUrl: string): Promise<Buffer> {
    if (packageUrl.startsWith("file://")) {
      return readFile(new URL(packageUrl));
    }

    if (packageUrl.startsWith("http://") || packageUrl.startsWith("https://")) {
      const response = await fetch(packageUrl);

      if (!response.ok) {
        throw new BadRequestException(`Failed to read app package: ${response.status}`);
      }

      return Buffer.from(await response.arrayBuffer());
    }

    return readFile(packageUrl);
  }

  private async getPermissionDiff(fromVersionId: string, toVersionId: string): Promise<PermissionDiff> {
    const [fromPermissions, toPermissions] = await Promise.all([
      this.listPermissions(fromVersionId),
      this.listPermissions(toVersionId)
    ]);
    const fromSet = new Set(fromPermissions);
    const toSet = new Set(toPermissions);

    return {
      added: toPermissions.filter((permission) => !fromSet.has(permission)),
      removed: fromPermissions.filter((permission) => !toSet.has(permission)),
      unchanged: toPermissions.filter((permission) => fromSet.has(permission))
    };
  }

  private async listPermissions(appVersionId: string): Promise<string[]> {
    const rows = await this.databaseService.db
      .select({ permission: appPermissions.permission })
      .from(appPermissions)
      .where(eq(appPermissions.appVersionId, appVersionId));

    return rows.map((row) => row.permission).sort();
  }

  private async recordLifecycleAudit(
    tx: Parameters<AuditService["record"]>[1],
    userId: string,
    action: typeof AUDIT_ACTION[keyof typeof AUDIT_ACTION],
    installationId: string,
    metadata: Record<string, unknown>
  ): Promise<void> {
    if (!tx) {
      throw new Error("Transaction is required for lifecycle audit");
    }

    await this.auditService.record(
      {
        actorType: ACTOR_TYPE.USER,
        actorId: userId,
        action,
        targetType: AUDIT_TARGET_TYPE.APP_INSTALLATION,
        targetId: installationId,
        metadata
      },
      tx
    );
  }

  private toInstalledAppView(input: {
    installation: AppInstallationRow;
    definition: AppDefinitionRow;
    version: Pick<AppVersionRow, "version">;
    latestVersion: string;
  }): InstalledAppView {
    return {
      installationId: input.installation.id,
      appId: input.definition.appId,
      name: input.definition.name,
      publisher: input.definition.publisher,
      isCore: input.definition.isCore,
      status: input.installation.status,
      version: input.version.version,
      installedAt: input.installation.installedAt,
      updatedAt: input.installation.updatedAt,
      uninstalledAt: input.installation.uninstalledAt,
      updateAvailable: semver.gt(input.latestVersion, input.version.version),
      latestVersion: input.latestVersion
    };
  }
}
