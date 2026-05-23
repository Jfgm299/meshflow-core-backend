import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { BadRequestException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import Ajv from "ajv";
import * as semver from "semver";
import { and, eq, inArray } from "drizzle-orm";
import { StructuredLogger } from "../../common/logging/structured-logger";
import { DatabaseService } from "../../database/database.service";
import {
  appCollections,
  appDefinitions,
  appJobDefinitions,
  appPermissions,
  appSettingsSchemas,
  appVersions
} from "../../database/schema";
import { APP_TYPE, APP_VERSION_STATUS } from "../../database/schema/enums";
import { AppManifestService } from "../app-manifest/app-manifest.service";
import { APP_REGISTRY_SCHEMA } from "./app-registry.schema";
import type {
  AppRegistryDocument,
  CatalogAppView,
  DeprecatedVersionsResult,
  RegistrySyncResult
} from "./app-registry.types";

@Injectable()
export class AppRegistryService {
  private readonly logger = new StructuredLogger(AppRegistryService.name);
  private readonly ajv = new Ajv({ allErrors: true });
  private readonly validateRegistry = this.ajv.compile(APP_REGISTRY_SCHEMA);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly configService: ConfigService,
    private readonly appManifestService: AppManifestService
  ) {}

  async syncConfiguredSources(): Promise<RegistrySyncResult> {
    const registrySources = this.configService.get<string[]>("registrySources") ?? [];
    return this.syncSources(registrySources);
  }

  async syncSources(sources: string[]): Promise<RegistrySyncResult> {
    const result: RegistrySyncResult = {
      syncedApps: 0,
      syncedVersions: 0,
      failedApps: []
    };

    for (const source of sources) {
      try {
        const registry = await this.loadRegistry(source);
        const sourceResult = await this.syncRegistry(registry);
        result.syncedApps += sourceResult.syncedApps;
        result.syncedVersions += sourceResult.syncedVersions;
        result.failedApps.push(...sourceResult.failedApps);
      } catch (error) {
        this.logger.warn({
          event: "registry.source.sync.failed",
          message: "Failed to sync registry source",
          details: {
            source,
            reason: this.getErrorMessage(error)
          }
        });
      }
    }

    return result;
  }

  async syncRegistry(registry: AppRegistryDocument): Promise<RegistrySyncResult> {
    const result: RegistrySyncResult = {
      syncedApps: 0,
      syncedVersions: 0,
      failedApps: []
    };

    this.validate(registry);

    for (const app of registry.apps) {
      try {
        if (!semver.valid(app.latestVersion)) {
          throw new BadRequestException(`Invalid latestVersion for ${app.id}`);
        }

        const resolvedManifest = await this.appManifestService.loadFromUrl(app.manifestUrl);

        if (resolvedManifest.manifest.id !== app.id) {
          throw new BadRequestException(`Registry id ${app.id} does not match manifest id`);
        }

        if (resolvedManifest.manifest.version !== app.latestVersion) {
          throw new BadRequestException(`Registry latestVersion does not match manifest version`);
        }

        await this.databaseService.transaction(async (tx) => {
          const [definition] = await tx
            .insert(appDefinitions)
            .values({
              appId: resolvedManifest.manifest.id,
              name: resolvedManifest.manifest.name,
              publisher: resolvedManifest.manifest.publisher,
              type: APP_TYPE.REMOTE_SERVICE,
              isCore: false
            })
            .onConflictDoUpdate({
              target: appDefinitions.appId,
              set: {
                name: resolvedManifest.manifest.name,
                publisher: resolvedManifest.manifest.publisher,
                type: APP_TYPE.REMOTE_SERVICE,
                updatedAt: new Date()
              }
            })
            .returning({ id: appDefinitions.id });

          if (!definition) {
            throw new Error(`Failed to upsert app definition ${app.id}`);
          }

          const [version] = await tx
            .insert(appVersions)
            .values({
              appDefinitionId: definition.id,
              version: resolvedManifest.manifest.version,
              coreCompatibility: resolvedManifest.manifest.compatibility.core,
              manifestUrl: app.manifestUrl,
              packageUrl: this.resolveRelativeUrl(app.manifestUrl, app.packageUrl),
              checksum: app.checksum,
              baseUrl: resolvedManifest.manifest.service.baseUrl,
              healthPath: resolvedManifest.manifest.service.healthPath,
              openapiPath: resolvedManifest.manifest.service.openapiPath,
              manifestJson: resolvedManifest.manifest,
              status: APP_VERSION_STATUS.AVAILABLE
            })
            .onConflictDoUpdate({
              target: [appVersions.appDefinitionId, appVersions.version],
              set: {
                coreCompatibility: resolvedManifest.manifest.compatibility.core,
                manifestUrl: app.manifestUrl,
                packageUrl: this.resolveRelativeUrl(app.manifestUrl, app.packageUrl),
                checksum: app.checksum,
                baseUrl: resolvedManifest.manifest.service.baseUrl,
                healthPath: resolvedManifest.manifest.service.healthPath,
                openapiPath: resolvedManifest.manifest.service.openapiPath,
                manifestJson: resolvedManifest.manifest,
                status: APP_VERSION_STATUS.AVAILABLE,
                updatedAt: new Date()
              }
            })
            .returning({ id: appVersions.id });

          if (!version) {
            throw new Error(`Failed to upsert app version ${app.id}`);
          }

          await tx.delete(appPermissions).where(eq(appPermissions.appVersionId, version.id));
          await tx.delete(appCollections).where(eq(appCollections.appVersionId, version.id));
          await tx.delete(appJobDefinitions).where(eq(appJobDefinitions.appVersionId, version.id));

          await tx
            .insert(appSettingsSchemas)
            .values({
              appVersionId: version.id,
              schemaUrl: resolvedManifest.settingsSchema.schemaUrl,
              schemaJson: resolvedManifest.settingsSchema.schema,
              schemaHash: this.hashJson(resolvedManifest.settingsSchema.schema)
            })
            .onConflictDoUpdate({
              target: appSettingsSchemas.appVersionId,
              set: {
                schemaUrl: resolvedManifest.settingsSchema.schemaUrl,
                schemaJson: resolvedManifest.settingsSchema.schema,
                schemaHash: this.hashJson(resolvedManifest.settingsSchema.schema),
                updatedAt: new Date()
              }
            });

          if (resolvedManifest.manifest.permissions.length > 0) {
            await tx.insert(appPermissions).values(
              resolvedManifest.manifest.permissions.map((permission) => ({
                appVersionId: version.id,
                permission
              }))
            );
          }

          if (resolvedManifest.collectionSchemas.length > 0) {
            await tx.insert(appCollections).values(
              resolvedManifest.collectionSchemas.map((collection) => ({
                appVersionId: version.id,
                name: collection.name,
                schemaJson: collection.schema
              }))
            );
          }

          const jobs = resolvedManifest.manifest.jobs ?? [];

          if (jobs.length > 0) {
            await tx.insert(appJobDefinitions).values(
              jobs.map((job) => ({
                appVersionId: version.id,
                jobId: job.id,
                name: job.name,
                path: job.path,
                method: job.method,
                scheduleJson: job.schedule,
                enabled: job.enabled,
                timeoutMs: job.timeoutMs ?? null
              }))
            );
          }
        });

        result.syncedApps += 1;
        result.syncedVersions += 1;
      } catch (error) {
        const reason = this.getErrorMessage(error);
        this.logger.warn({
          event: "registry.app.sync.failed",
          message: "Failed to sync registry app",
          appId: app.id,
          details: { reason }
        });
        result.failedApps.push({ appId: app.id, reason });
      }
    }

    return result;
  }

  async listCatalogApps(): Promise<CatalogAppView[]> {
    const rows = await this.databaseService.db
      .select({
        id: appDefinitions.id,
        appId: appDefinitions.appId,
        name: appDefinitions.name,
        publisher: appDefinitions.publisher,
        type: appDefinitions.type,
        isCore: appDefinitions.isCore,
        version: appVersions.version,
        status: appVersions.status,
        baseUrl: appVersions.baseUrl,
        healthPath: appVersions.healthPath,
        openapiPath: appVersions.openapiPath
      })
      .from(appDefinitions)
      .innerJoin(appVersions, eq(appDefinitions.id, appVersions.appDefinitionId))
      .where(eq(appVersions.status, APP_VERSION_STATUS.AVAILABLE));

    const apps = new Map<string, CatalogAppView>();

    for (const row of rows) {
      const existing = apps.get(row.id);
      const app =
        existing ??
        ({
          id: row.id,
          appId: row.appId,
          name: row.name,
          publisher: row.publisher,
          type: row.type,
          isCore: row.isCore,
          versions: []
        } satisfies CatalogAppView);

      const currentLatestVersion = app.versions[0];
      if (currentLatestVersion && semver.gte(currentLatestVersion.version, row.version)) {
        apps.set(row.id, app);
        continue;
      }

      app.versions = [
        {
          version: row.version,
          status: row.status,
          baseUrl: row.baseUrl,
          healthPath: row.healthPath,
          openapiPath: row.openapiPath
        }
      ];
      apps.set(row.id, app);
    }

    return [...apps.values()];
  }

  async deprecateNonLatestVersions(): Promise<DeprecatedVersionsResult> {
    const result: DeprecatedVersionsResult = {
      scannedAppDefinitions: 0,
      deprecatedVersions: 0,
      skippedLatestVersions: 0,
      skippedNoAvailableLatest: 0
    };

    const definitions = await this.databaseService.db
      .select({ id: appDefinitions.id })
      .from(appDefinitions);

    result.scannedAppDefinitions = definitions.length;

    for (const definition of definitions) {
      const availableOnlyVersions = await this.databaseService.db
        .select({ id: appVersions.id, version: appVersions.version })
        .from(appVersions)
        .where(
          and(
            eq(appVersions.appDefinitionId, definition.id),
            eq(appVersions.status, APP_VERSION_STATUS.AVAILABLE)
          )
        );

      const validAvailableVersions = availableOnlyVersions.filter((version) => semver.valid(version.version));
      const latestAvailableVersion = validAvailableVersions.sort((left, right) =>
        semver.rcompare(left.version, right.version)
      )[0];

      if (!latestAvailableVersion) {
        result.skippedNoAvailableLatest += 1;
        continue;
      }

      result.skippedLatestVersions += 1;

      const deprecatedVersionIds = validAvailableVersions
        .filter((version) => version.id !== latestAvailableVersion.id)
        .map((version) => version.id);

      if (deprecatedVersionIds.length === 0) {
        continue;
      }

      await this.databaseService.db
        .update(appVersions)
        .set({ status: APP_VERSION_STATUS.DEPRECATED, updatedAt: new Date() })
        .where(inArray(appVersions.id, deprecatedVersionIds));

      result.deprecatedVersions += deprecatedVersionIds.length;
    }

    return result;
  }

  validate(input: unknown): AppRegistryDocument {
    if (!this.validateRegistry(input)) {
      throw new BadRequestException({
        code: "APP_REGISTRY_INVALID",
        errors: this.validateRegistry.errors ?? []
      });
    }

    return input;
  }

  private async loadRegistry(url: string): Promise<AppRegistryDocument> {
    const content = await this.readText(url);
    const parsed = JSON.parse(content) as unknown;
    const registry = this.validate(parsed);

    return {
      ...registry,
      apps: registry.apps.map((app) => ({
        ...app,
        manifestUrl: this.resolveRelativeUrl(url, app.manifestUrl)
      }))
    };
  }

  private async readText(url: string): Promise<string> {
    if (url.startsWith("file://")) {
      return readFile(new URL(url), "utf8");
    }

    if (url.startsWith("http://") || url.startsWith("https://")) {
      const response = await fetch(url);

      if (!response.ok) {
        throw new BadRequestException(`Failed to read ${url}: ${response.status}`);
      }

      return response.text();
    }

    return readFile(url, "utf8");
  }

  private getErrorMessage(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }

    return JSON.stringify(error);
  }

  private resolveRelativeUrl(baseUrl: string, relativePath: string): string {
    if (relativePath.startsWith("http://") || relativePath.startsWith("https://")) {
      return relativePath;
    }

    if (relativePath.startsWith("file://")) {
      return relativePath;
    }

    if (baseUrl.startsWith("file://")) {
      return new URL(relativePath, baseUrl).toString();
    }

    if (baseUrl.startsWith("http://") || baseUrl.startsWith("https://")) {
      return new URL(relativePath, baseUrl).toString();
    }

    return resolve(dirname(baseUrl), relativePath);
  }

  private hashJson(value: Record<string, unknown>): string {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
  }
}
