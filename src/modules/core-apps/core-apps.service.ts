import { Injectable } from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import { DatabaseService, type DatabaseTransaction } from "../../database/database.service";
import { appDefinitions, appInstallations, appSettings, appVersions } from "../../database/schema";
import { APP_INSTALLATION_STATUS, APP_TYPE, APP_VERSION_STATUS } from "../../database/schema/enums";
import { CORE_APP_ID, CORE_APP_VERSION, type CoreAppId } from "./core-app.constants";

interface CoreAppDefinitionSeed {
  appId: CoreAppId;
  name: string;
  publisher: string;
  manifest: Record<string, unknown>;
}

interface CoreAppVersionRecord {
  appDefinitionId: string;
  appVersionId: string;
}

const CORE_APPS: CoreAppDefinitionSeed[] = [
  {
    appId: CORE_APP_ID.APP_STORE,
    name: "App Store",
    publisher: "meshflow",
    manifest: {
      schemaVersion: "1.0",
      id: CORE_APP_ID.APP_STORE,
      name: "App Store",
      version: CORE_APP_VERSION,
      type: APP_TYPE.REMOTE_SERVICE,
      core: true
    }
  },
  {
    appId: CORE_APP_ID.SETTINGS,
    name: "Settings",
    publisher: "meshflow",
    manifest: {
      schemaVersion: "1.0",
      id: CORE_APP_ID.SETTINGS,
      name: "Settings",
      version: CORE_APP_VERSION,
      type: APP_TYPE.REMOTE_SERVICE,
      core: true
    }
  }
] as const;

@Injectable()
export class CoreAppsService {
  constructor(private readonly databaseService: DatabaseService) {}

  async ensureCoreApps(): Promise<void> {
    for (const coreApp of CORE_APPS) {
      await this.ensureCoreApp(coreApp);
    }
  }

  async installCoreAppsForUser(userId: string, tx: DatabaseTransaction): Promise<void> {
    for (const coreApp of CORE_APPS) {
      const coreAppVersion = await this.ensureCoreApp(coreApp, tx);

      await tx
        .insert(appInstallations)
        .values({
          userId,
          appDefinitionId: coreAppVersion.appDefinitionId,
          appVersionId: coreAppVersion.appVersionId,
          status: APP_INSTALLATION_STATUS.INSTALLED
        })
        .onConflictDoNothing();

      await tx
        .insert(appSettings)
        .values({
          userId,
          appDefinitionId: coreAppVersion.appDefinitionId,
          settingsJson: {}
        })
        .onConflictDoNothing();
    }
  }

  async getInstalledCoreAppIds(userId: string): Promise<string[]> {
    const rows = await this.databaseService.db
      .select({ appId: appDefinitions.appId })
      .from(appInstallations)
      .innerJoin(appDefinitions, eq(appInstallations.appDefinitionId, appDefinitions.id))
      .where(
        and(
          eq(appInstallations.userId, userId),
          eq(appDefinitions.isCore, true),
          eq(appInstallations.status, APP_INSTALLATION_STATUS.INSTALLED)
        )
      );

    return rows.map((row) => row.appId);
  }

  private async ensureCoreApp(
    coreApp: CoreAppDefinitionSeed,
    tx: DatabaseTransaction | typeof this.databaseService.db = this.databaseService.db
  ): Promise<CoreAppVersionRecord> {
    const [definition] = await tx
      .insert(appDefinitions)
      .values({
        appId: coreApp.appId,
        name: coreApp.name,
        publisher: coreApp.publisher,
        type: APP_TYPE.REMOTE_SERVICE,
        isCore: true
      })
      .onConflictDoUpdate({
        target: appDefinitions.appId,
        set: {
          name: coreApp.name,
          publisher: coreApp.publisher,
          isCore: true,
          updatedAt: new Date()
        }
      })
      .returning({ id: appDefinitions.id });

    if (!definition) {
      throw new Error(`Failed to ensure core app ${coreApp.appId}`);
    }

    const [version] = await tx
      .insert(appVersions)
      .values({
        appDefinitionId: definition.id,
        version: CORE_APP_VERSION,
        coreCompatibility: ">=1.0.0",
        manifestUrl: `internal://${coreApp.appId}/manifest.json`,
        baseUrl: `internal://${coreApp.appId}`,
        healthPath: "/health",
        openapiPath: "/docs-json",
        manifestJson: coreApp.manifest,
        status: APP_VERSION_STATUS.AVAILABLE
      })
      .onConflictDoUpdate({
        target: [appVersions.appDefinitionId, appVersions.version],
        set: {
          manifestJson: coreApp.manifest,
          status: APP_VERSION_STATUS.AVAILABLE,
          updatedAt: new Date()
        }
      })
      .returning({ id: appVersions.id });

    if (!version) {
      throw new Error(`Failed to ensure core app version ${coreApp.appId}`);
    }

    return {
      appDefinitionId: definition.id,
      appVersionId: version.id
    };
  }
}
