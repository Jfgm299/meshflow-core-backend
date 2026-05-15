import { Controller, Get, Param, Post, UseGuards, NotFoundException } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiUnauthorizedResponse,
  ApiTags
} from "@nestjs/swagger";
import { AppRegistryService } from "../app-registry/app-registry.service";
import type { CatalogAppView, RegistrySyncResult } from "../app-registry/app-registry.types";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { Roles } from "../auth/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";
import { ROLE_NAME } from "../roles/role.constants";

@ApiTags("app-store")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("app-store")
export class AppStoreController {
  constructor(private readonly appRegistryService: AppRegistryService) {}

  @Get("apps")
  @ApiOperation({
    summary: "List catalog apps",
    description:
      "Returns the app catalog visible to authenticated users. Catalog entries are sourced from configured registries and include installable versions/metadata, not user installation state."
  })
  @ApiOkResponse({ description: "Catalog apps available for discovery and installation." })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  async listApps(): Promise<CatalogAppView[]> {
    return this.appRegistryService.listCatalogApps();
  }

  @Get("apps/:appId")
  @ApiOperation({
    summary: "Get catalog app detail",
    description:
      "Returns catalog metadata for one app ID, including the versions known to the registry. This does not install the app or prove the current user has it installed."
  })
  @ApiParam({ name: "appId", description: "Stable app identifier from the registry catalog." })
  @ApiOkResponse({ description: "Catalog metadata for the requested app." })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  @ApiNotFoundResponse({ description: "No catalog app exists for the provided appId." })
  async getApp(@Param("appId") appId: string): Promise<CatalogAppView> {
    const apps = await this.appRegistryService.listCatalogApps();
    const app = apps.find((catalogApp) => catalogApp.appId === appId);

    if (!app) {
      throw new NotFoundException("App not found");
    }

    return app;
  }

  @Post("sync")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(ROLE_NAME.ADMIN)
  @ApiOperation({
    summary: "Synchronize configured app registries",
    description:
      "Admin-only operation that pulls the latest app definitions from configured registry sources and upserts the local catalog. This can change which versions are available for future installs."
  })
  @ApiOkResponse({ description: "Registry sync completed with per-source results." })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  @ApiForbiddenResponse({ description: "The authenticated user is not an administrator." })
  async sync(): Promise<RegistrySyncResult> {
    return this.appRegistryService.syncConfiguredSources();
  }
}
