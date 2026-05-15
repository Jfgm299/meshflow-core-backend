import { Body, Controller, Delete, Get, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { AuthenticatedUser } from "../auth/auth.types";
import { AppInstallationsService } from "./app-installations.service";
import { AppLifecycleVersionDto } from "./app-installations.dto";
import type { AppLifecycleResult, AppUpdateResult, InstalledAppView } from "./app-installations.types";

@ApiTags("my-apps")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("my/apps")
export class AppInstallationsController {
  constructor(private readonly appInstallationsService: AppInstallationsService) {}

  @Get()
  @ApiOkResponse({ description: "Current user's app installations" })
  async list(@CurrentUser() user: AuthenticatedUser): Promise<InstalledAppView[]> {
    return this.appInstallationsService.listInstalledApps(user.id);
  }

  @Post(":appId/install")
  @ApiBody({ type: AppLifecycleVersionDto, required: false })
  @ApiOkResponse({ description: "Install an app for the current user" })
  async install(
    @CurrentUser() user: AuthenticatedUser,
    @Param("appId") appId: string,
    @Body() body: AppLifecycleVersionDto = {}
  ): Promise<AppLifecycleResult> {
    return this.appInstallationsService.install(user.id, appId, body.version);
  }

  @Post(":appId/update")
  @ApiBody({ type: AppLifecycleVersionDto, required: false })
  @ApiOkResponse({ description: "Update an installed app for the current user" })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param("appId") appId: string,
    @Body() body: AppLifecycleVersionDto = {}
  ): Promise<AppUpdateResult> {
    return this.appInstallationsService.update(user.id, appId, body.version);
  }

  @Delete(":appId")
  @ApiOkResponse({ description: "Uninstall a non-core app for the current user" })
  async uninstall(
    @CurrentUser() user: AuthenticatedUser,
    @Param("appId") appId: string
  ): Promise<AppLifecycleResult> {
    return this.appInstallationsService.uninstall(user.id, appId);
  }
}
