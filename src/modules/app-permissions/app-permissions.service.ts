import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import { DatabaseService } from "../../database/database.service";
import { appDefinitions, appInstallations, appPermissions, appVersions } from "../../database/schema";
import { APP_INSTALLATION_STATUS, APP_VERSION_STATUS } from "../../database/schema/enums";

export interface AppDefinitionContext {
  id: string;
  appId: string;
}

@Injectable()
export class AppPermissionsService {
  constructor(private readonly databaseService: DatabaseService) {}

  async getAppDefinition(appId: string): Promise<AppDefinitionContext> {
    const [definition] = await this.databaseService.db
      .select({ id: appDefinitions.id, appId: appDefinitions.appId })
      .from(appDefinitions)
      .where(eq(appDefinitions.appId, appId));

    if (!definition) {
      throw new NotFoundException("App not found");
    }

    return definition;
  }

  async assertAppHasAvailableVersion(appDefinitionId: string): Promise<void> {
    const rows = await this.databaseService.db
      .select({ id: appVersions.id })
      .from(appVersions)
      .where(
        and(
          eq(appVersions.appDefinitionId, appDefinitionId),
          eq(appVersions.status, APP_VERSION_STATUS.AVAILABLE)
        )
      )
      .limit(1);

    if (rows.length === 0) {
      throw new ForbiddenException("App is not active");
    }
  }

  async assertScopesDeclaredByAvailableVersions(appDefinitionId: string, scopes: string[]): Promise<void> {
    if (scopes.length === 0) {
      return;
    }

    const declared = await this.listDeclaredPermissionsForAvailableVersions(appDefinitionId);
    const missing = scopes.filter((scope) => !declared.has(scope));

    if (missing.length > 0) {
      throw new ForbiddenException(`Scopes are not declared by app permissions: ${missing.join(", ")}`);
    }
  }

  async assertActiveInstallationForUser(appDefinitionId: string, userId: string): Promise<void> {
    const rows = await this.databaseService.db
      .select({ id: appInstallations.id })
      .from(appInstallations)
      .where(
        and(
          eq(appInstallations.appDefinitionId, appDefinitionId),
          eq(appInstallations.userId, userId),
          eq(appInstallations.status, APP_INSTALLATION_STATUS.INSTALLED)
        )
      )
      .limit(1);

    if (rows.length === 0) {
      throw new ForbiddenException("App is not installed for the requested user");
    }
  }

  async assertScopesDeclaredByActiveInstallation(
    appDefinitionId: string,
    userId: string,
    scopes: string[]
  ): Promise<void> {
    if (scopes.length === 0) {
      return;
    }

    const rows = await this.databaseService.db
      .select({ permission: appPermissions.permission })
      .from(appInstallations)
      .innerJoin(appPermissions, eq(appInstallations.appVersionId, appPermissions.appVersionId))
      .where(
        and(
          eq(appInstallations.appDefinitionId, appDefinitionId),
          eq(appInstallations.userId, userId),
          eq(appInstallations.status, APP_INSTALLATION_STATUS.INSTALLED)
        )
      );

    const declared = new Set(rows.map((row) => row.permission));
    const missing = scopes.filter((scope) => !declared.has(scope));

    if (missing.length > 0) {
      throw new ForbiddenException(`Scopes are not declared by the installed app version: ${missing.join(", ")}`);
    }
  }

  private async listDeclaredPermissionsForAvailableVersions(appDefinitionId: string): Promise<Set<string>> {
    const rows = await this.databaseService.db
      .select({ permission: appPermissions.permission })
      .from(appVersions)
      .innerJoin(appPermissions, eq(appVersions.id, appPermissions.appVersionId))
      .where(
        and(
          eq(appVersions.appDefinitionId, appDefinitionId),
          eq(appVersions.status, APP_VERSION_STATUS.AVAILABLE)
        )
      );

    return new Set(rows.map((row) => row.permission));
  }
}
