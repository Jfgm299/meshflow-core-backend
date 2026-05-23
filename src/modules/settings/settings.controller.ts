import { Body, Controller, Get, Param, Patch, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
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
import {
  ConfigurableAppSettingsDetailDto,
  ConfigurableAppSummaryDto,
  UpdateSettingsRequestDto
} from "./settings.dto";
import type { ConfigurableAppSettingsDetail, ConfigurableAppSummary, UserSettingsProfile } from "./settings.service";
import { SettingsService } from "./settings.service";

@ApiTags("settings")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("settings")
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get("me")
  @ApiOperation({
    summary: "Get current user settings",
    description:
      "Returns preference settings owned by the authenticated user, such as language. Settings are user-scoped and cannot be read for another account through this endpoint."
  })
  @ApiOkResponse({ description: "Settings for the authenticated user." })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  async getMySettings(@CurrentUser() user: AuthenticatedUser): Promise<UserSettingsProfile> {
    return this.settingsService.getUserSettings(user.id);
  }

  @Get("apps")
  @ApiOperation({
    summary: "List configurable installed apps",
    description:
      "Returns active apps installed by the authenticated user that have a persisted settings schema. Apps without persisted schemas are excluded from this Settings V2 discovery contract."
  })
  @ApiOkResponse({
    description: "Configurable apps installed by the authenticated user.",
    type: ConfigurableAppSummaryDto,
    isArray: true
  })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  async listConfigurableApps(@CurrentUser() user: AuthenticatedUser): Promise<ConfigurableAppSummary[]> {
    return this.settingsService.listConfigurableApps(user.id);
  }

  @Get("apps/:appId")
  @ApiOperation({
    summary: "Get installed app settings detail",
    description:
      "Returns app metadata, the persisted settings schema, and current non-secret settings values for one active app installed by the authenticated user. Missing settings rows default to an empty object."
  })
  @ApiParam({ name: "appId", description: "Stable app identifier for an installed configurable app." })
  @ApiOkResponse({ description: "Settings metadata and current values for the app.", type: ConfigurableAppSettingsDetailDto })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  @ApiNotFoundResponse({ description: "The app is not installed by the user or has no persisted settings schema." })
  async getConfigurableAppSettings(
    @CurrentUser() user: AuthenticatedUser,
    @Param("appId") appId: string
  ): Promise<ConfigurableAppSettingsDetail> {
    return this.settingsService.getConfigurableAppSettings(user.id, appId);
  }

  @Patch("me")
  @ApiOperation({
    summary: "Update current user settings",
    description:
      "Updates preference settings for the authenticated user only. Unknown fields are rejected so clients should send only supported preferences."
  })
  @ApiBody({ type: UpdateSettingsRequestDto })
  @ApiOkResponse({ description: "Updated settings for the authenticated user." })
  @ApiBadRequestResponse({ description: "The settings payload failed validation." })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  async updateMySettings(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: UpdateSettingsRequestDto
  ): Promise<UserSettingsProfile> {
    return this.settingsService.updateUserSettings(user.id, {
      preferredLanguage: body.preferredLanguage
    });
  }
}
