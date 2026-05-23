import { Injectable, NotFoundException } from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import { DatabaseService } from "../../database/database.service";
import {
  appDefinitions,
  appInstallations,
  appSettings,
  appSettingsSchemas,
  appVersions,
  users
} from "../../database/schema";
import { APP_INSTALLATION_STATUS, APP_TYPE, type AppType } from "../../database/schema/enums";

export interface UserSettingsProfile {
  preferredLanguage: string;
}

export interface ConfigurableAppSettingsSchemaView {
  schemaUrl: string;
  schemaHash: string | null;
  schemaJson: Record<string, unknown>;
}

export interface ConfigurableAppSummary {
  appId: string;
  name: string;
  type: AppType;
  installedVersion: string;
  isCore: boolean;
  settingsAvailable: true;
  settingsSchema: ConfigurableAppSettingsSchemaView;
}

export interface ConfigurableAppMetadata {
  appId: string;
  name: string;
  type: AppType;
  installedVersion: string;
  isCore: boolean;
}

export interface ConfigurableAppSettingsDetail {
  app: ConfigurableAppMetadata;
  settingsSchema: ConfigurableAppSettingsSchemaView;
  settingsJson: Record<string, unknown>;
}

interface ConfigurableAppRow {
  appId: string;
  name: string;
  type: string;
  isCore: boolean;
  installedVersion: string;
  schemaUrl: string;
  schemaHash: string | null;
  schemaJson: unknown;
}

@Injectable()
export class SettingsService {
  constructor(private readonly databaseService: DatabaseService) {}

  async getUserSettings(userId: string): Promise<UserSettingsProfile> {
    const [user] = await this.databaseService.db
      .select({ preferredLanguage: users.preferredLanguage })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      throw new Error("User not found");
    }

    return { preferredLanguage: user.preferredLanguage };
  }

  async updateUserSettings(userId: string, input: UserSettingsProfile): Promise<UserSettingsProfile> {
    const [updatedUser] = await this.databaseService.db
      .update(users)
      .set({ preferredLanguage: input.preferredLanguage, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning({ preferredLanguage: users.preferredLanguage });

    if (!updatedUser) {
      throw new Error("User not found");
    }

    return { preferredLanguage: updatedUser.preferredLanguage };
  }

  async listConfigurableApps(userId: string): Promise<ConfigurableAppSummary[]> {
    const rows = await this.databaseService.db
      .select({
        appId: appDefinitions.appId,
        name: appDefinitions.name,
        type: appDefinitions.type,
        isCore: appDefinitions.isCore,
        installedVersion: appVersions.version,
        schemaUrl: appSettingsSchemas.schemaUrl,
        schemaHash: appSettingsSchemas.schemaHash,
        schemaJson: appSettingsSchemas.schemaJson
      })
      .from(appInstallations)
      .innerJoin(appDefinitions, eq(appInstallations.appDefinitionId, appDefinitions.id))
      .innerJoin(appVersions, eq(appInstallations.appVersionId, appVersions.id))
      .innerJoin(appSettingsSchemas, eq(appVersions.id, appSettingsSchemas.appVersionId))
      .where(
        and(
          eq(appInstallations.userId, userId),
          eq(appInstallations.status, APP_INSTALLATION_STATUS.INSTALLED)
        )
      );

    return rows
      .map((row) => this.toConfigurableAppSummary(row))
      .sort((left, right) => left.appId.localeCompare(right.appId));
  }

  async getConfigurableAppSettings(userId: string, appId: string): Promise<ConfigurableAppSettingsDetail> {
    const [appRow] = await this.databaseService.db
      .select({
        appId: appDefinitions.appId,
        name: appDefinitions.name,
        type: appDefinitions.type,
        isCore: appDefinitions.isCore,
        installedVersion: appVersions.version,
        schemaUrl: appSettingsSchemas.schemaUrl,
        schemaHash: appSettingsSchemas.schemaHash,
        schemaJson: appSettingsSchemas.schemaJson
      })
      .from(appInstallations)
      .innerJoin(appDefinitions, eq(appInstallations.appDefinitionId, appDefinitions.id))
      .innerJoin(appVersions, eq(appInstallations.appVersionId, appVersions.id))
      .innerJoin(appSettingsSchemas, eq(appVersions.id, appSettingsSchemas.appVersionId))
      .where(
        and(
          eq(appInstallations.userId, userId),
          eq(appInstallations.status, APP_INSTALLATION_STATUS.INSTALLED),
          eq(appDefinitions.appId, appId)
        )
      )
      .limit(1);

    if (!appRow) {
      throw new NotFoundException("Configurable app not found");
    }

    const [settingsRow] = await this.databaseService.db
      .select({ settingsJson: appSettings.settingsJson })
      .from(appSettings)
      .innerJoin(appDefinitions, eq(appSettings.appDefinitionId, appDefinitions.id))
      .where(and(eq(appSettings.userId, userId), eq(appDefinitions.appId, appId)))
      .limit(1);

    return {
      app: {
        appId: appRow.appId,
        name: appRow.name,
        type: this.toAppType(appRow.type),
        installedVersion: appRow.installedVersion,
        isCore: appRow.isCore
      },
      settingsSchema: this.toSettingsSchemaView(appRow),
      settingsJson: this.toJsonObject(settingsRow?.settingsJson)
    };
  }

  private toConfigurableAppSummary(row: ConfigurableAppRow): ConfigurableAppSummary {
    return {
      appId: row.appId,
      name: row.name,
      type: this.toAppType(row.type),
      installedVersion: row.installedVersion,
      isCore: row.isCore,
      settingsAvailable: true,
      settingsSchema: this.toSettingsSchemaView(row)
    };
  }

  private toSettingsSchemaView(row: Pick<ConfigurableAppRow, "schemaUrl" | "schemaHash" | "schemaJson">): ConfigurableAppSettingsSchemaView {
    return {
      schemaUrl: row.schemaUrl,
      schemaHash: row.schemaHash,
      schemaJson: this.toJsonObject(row.schemaJson)
    };
  }

  private toJsonObject(value: unknown): Record<string, unknown> {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }

    return {};
  }

  private toAppType(value: string): AppType {
    if (value === APP_TYPE.REMOTE_SERVICE || value === APP_TYPE.SYSTEM_CORE) {
      return value;
    }

    throw new Error(`Unsupported app type: ${value}`);
  }
}
