import { Body, Controller, Delete, Get, Param, Post, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiUnauthorizedResponse,
  ApiTags
} from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { AuthenticatedUser } from "../auth/auth.types";
import { AppInstallationsService } from "./app-installations.service";
import { AppLifecycleRequestDto } from "./app-installations.dto";
import type { AppLifecycleResult, AppUpdateResult, InstalledAppView } from "./app-installations.types";

@ApiTags("my-apps")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("my/apps")
export class AppInstallationsController {
  constructor(private readonly appInstallationsService: AppInstallationsService) {}

  @Get()
  @ApiOperation({
    summary: "List current user's installed apps",
    description:
      "Returns the apps currently installed for the authenticated user, including lifecycle/version state. Catalog apps that are available but not installed are not included."
  })
  @ApiOkResponse({ description: "Installed apps for the authenticated user." })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  async list(@CurrentUser() user: AuthenticatedUser): Promise<InstalledAppView[]> {
    return this.appInstallationsService.listInstalledApps(user.id);
  }

  @Post(":appId/install")
  @ApiOperation({
    summary: "Install an app for the current user",
    description:
      "Creates an active installation for a catalog app and provisions any lifecycle metadata required by the latest available version. Public version selection is not supported."
  })
  @ApiParam({ name: "appId", description: "Catalog app identifier to install for the authenticated user." })
  @ApiBody({ schema: { type: "object", additionalProperties: false }, required: false })
  @ApiOkResponse({ description: "The app was installed or returned with its resulting lifecycle state." })
  @ApiBadRequestResponse({ description: "The request body contains unsupported lifecycle fields." })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  @ApiNotFoundResponse({ description: "The app is not present in the catalog." })
  @ApiConflictResponse({ description: "The app is already installed or cannot transition to installed state." })
  async install(
    @CurrentUser() user: AuthenticatedUser,
    @Param("appId") appId: string,
    @Body() body: AppLifecycleRequestDto = new AppLifecycleRequestDto()
  ): Promise<AppLifecycleResult> {
    void body;
    return this.appInstallationsService.install(user.id, appId);
  }

  @Post(":appId/update")
  @ApiOperation({
    summary: "Update an installed app",
    description:
      "Transitions an existing user installation to the latest available version. Public version selection is not supported."
  })
  @ApiParam({ name: "appId", description: "Installed app identifier to update for the authenticated user." })
  @ApiBody({ schema: { type: "object", additionalProperties: false }, required: false })
  @ApiOkResponse({ description: "The installation was updated and returned with its new lifecycle state." })
  @ApiBadRequestResponse({ description: "The request body contains unsupported lifecycle fields." })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  @ApiNotFoundResponse({ description: "The app is not installed for the current user or is unknown to the catalog." })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param("appId") appId: string,
    @Body() body: AppLifecycleRequestDto = new AppLifecycleRequestDto()
  ): Promise<AppUpdateResult> {
    void body;
    return this.appInstallationsService.update(user.id, appId);
  }

  @Post(":appId/reinstall")
  @ApiOperation({
    summary: "Reinstall an active app installation",
    description:
      "Revalidates the installed app against the latest available version (manifest, package checksum, and remote healthcheck) and refreshes the installation lifecycle state. In MeshFlow V1 apps are remote services, so the Core does not replace local app files; it verifies the catalog/package metadata and resets the active installation to latest while preserving user data. Use this when an installed app is suspected to be corrupted or needs a clean lifecycle refresh."
  })
  @ApiParam({ name: "appId", description: "Installed app identifier to reinstall for the authenticated user." })
  @ApiBody({ schema: { type: "object", additionalProperties: false }, required: false })
  @ApiOkResponse({ description: "The app installation was revalidated and refreshed." })
  @ApiBadRequestResponse({ description: "The request body contains unsupported lifecycle fields, or the manifest/package checksum is invalid." })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  @ApiNotFoundResponse({ description: "The app is not actively installed for the current user." })
  async reinstall(
    @CurrentUser() user: AuthenticatedUser,
    @Param("appId") appId: string,
    @Body() body: AppLifecycleRequestDto = new AppLifecycleRequestDto()
  ): Promise<AppLifecycleResult> {
    void body;
    return this.appInstallationsService.reinstall(user.id, appId);
  }

  @Delete(":appId")
  @ApiOperation({
    summary: "Uninstall an app for the current user",
    description:
      "Removes a user app installation from the active lifecycle. Core/system apps cannot be uninstalled through this endpoint."
  })
  @ApiParam({ name: "appId", description: "Installed app identifier to uninstall for the authenticated user." })
  @ApiOkResponse({ description: "The app was uninstalled or returned with its resulting lifecycle state." })
  @ApiBadRequestResponse({ description: "The app cannot be uninstalled, for example because it is a core app." })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  @ApiNotFoundResponse({ description: "The app is not installed for the current user." })
  async uninstall(
    @CurrentUser() user: AuthenticatedUser,
    @Param("appId") appId: string
  ): Promise<AppLifecycleResult> {
    return this.appInstallationsService.uninstall(user.id, appId);
  }
}
