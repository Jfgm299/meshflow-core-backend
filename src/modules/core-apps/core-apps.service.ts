import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import { DatabaseService, type DatabaseTransaction } from "../../database/database.service";
import { appDefinitions, appInstallations, appSettings, appSettingsSchemas, appVersions } from "../../database/schema";
import { APP_INSTALLATION_STATUS, APP_VERSION_STATUS } from "../../database/schema/enums";
import {
  getSystemAppSettingsSchema,
  SYSTEM_APP_DESCRIPTORS,
  type SystemAppDescriptor
} from "./system-app.descriptors";

interface CoreAppVersionRecord {
  appDefinitionId: string;
  appVersionId: string;
}

@Injectable()
export class CoreAppsService {
  constructor(private readonly databaseService: DatabaseService) {}

  async ensureCoreApps(): Promise<void> {
    for (const coreApp of SYSTEM_APP_DESCRIPTORS) {
      await this.ensureCoreApp(coreApp);
    }
  }

  async installCoreAppsForUser(userId: string, tx: DatabaseTransaction): Promise<void> {
    for (const coreApp of SYSTEM_APP_DESCRIPTORS) {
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
    coreApp: SystemAppDescriptor,
    tx: DatabaseTransaction | typeof this.databaseService.db = this.databaseService.db
  ): Promise<CoreAppVersionRecord> {
    const [definition] = await tx
      .insert(appDefinitions)
      .values({
        appId: coreApp.appId,
        name: coreApp.name,
        publisher: coreApp.publisher,
        type: coreApp.type,
        isCore: true
      })
      .onConflictDoUpdate({
        target: appDefinitions.appId,
        set: {
          name: coreApp.name,
          publisher: coreApp.publisher,
          type: coreApp.type,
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
        version: coreApp.version,
        coreCompatibility: coreApp.manifest.compatibility.core,
        manifestUrl: coreApp.manifestUrl,
        baseUrl: coreApp.manifest.service.baseUrl,
        healthPath: coreApp.manifest.service.healthPath,
        openapiPath: coreApp.manifest.service.openapiPath,
        manifestJson: coreApp.manifest,
        status: APP_VERSION_STATUS.AVAILABLE
      })
      .onConflictDoUpdate({
        target: [appVersions.appDefinitionId, appVersions.version],
        set: {
          coreCompatibility: coreApp.manifest.compatibility.core,
          manifestUrl: coreApp.manifestUrl,
          baseUrl: coreApp.manifest.service.baseUrl,
          healthPath: coreApp.manifest.service.healthPath,
          openapiPath: coreApp.manifest.service.openapiPath,
          manifestJson: coreApp.manifest,
          status: APP_VERSION_STATUS.AVAILABLE,
          updatedAt: new Date()
        }
      })
      .returning({ id: appVersions.id });

    if (!version) {
      throw new Error(`Failed to ensure core app version ${coreApp.appId}`);
    }

    const settingsSchema = getSystemAppSettingsSchema(coreApp.appId);

    await tx
      .insert(appSettingsSchemas)
      .values({
        appVersionId: version.id,
        schemaUrl: coreApp.manifest.settings.schema,
        schemaJson: settingsSchema,
        schemaHash: this.hashJson(settingsSchema)
      })
      .onConflictDoUpdate({
        target: appSettingsSchemas.appVersionId,
        set: {
          schemaUrl: coreApp.manifest.settings.schema,
          schemaJson: settingsSchema,
          schemaHash: this.hashJson(settingsSchema),
          updatedAt: new Date()
        }
      });

    return {
      appDefinitionId: definition.id,
      appVersionId: version.id
    };
  }

  private hashJson(value: Record<string, unknown>): string {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
  }
}
