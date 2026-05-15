import { Body, Controller, Get, Patch, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiUnauthorizedResponse,
  ApiTags
} from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { AuthenticatedUser } from "../auth/auth.types";
import { UpdateSettingsRequestDto } from "./settings.dto";
import { SettingsService, type UserSettingsProfile } from "./settings.service";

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
