import { Controller, Get, Param, Post, UseGuards, NotFoundException } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiTags } from "@nestjs/swagger";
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
  @ApiOkResponse({ description: "Available apps" })
  async listApps(): Promise<CatalogAppView[]> {
    return this.appRegistryService.listCatalogApps();
  }

  @Get("apps/:appId")
  @ApiOkResponse({ description: "Available app detail" })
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
  @ApiOkResponse({ description: "Registry synced" })
  async sync(): Promise<RegistrySyncResult> {
    return this.appRegistryService.syncConfiguredSources();
  }
}
