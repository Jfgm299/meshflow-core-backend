import { BadRequestException, Body, Controller, Get, Patch, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { AuthenticatedUser } from "../auth/auth.types";
import { SettingsService, type UserSettingsProfile } from "./settings.service";

interface UpdateSettingsRequestBody {
  preferredLanguage?: string;
}

@ApiTags("settings")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("settings")
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get("me")
  @ApiOkResponse({ description: "Current user settings" })
  async getMySettings(@CurrentUser() user: AuthenticatedUser): Promise<UserSettingsProfile> {
    return this.settingsService.getUserSettings(user.id);
  }

  @Patch("me")
  @ApiOkResponse({ description: "Current user settings updated" })
  async updateMySettings(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: UpdateSettingsRequestBody
  ): Promise<UserSettingsProfile> {
    if (!body.preferredLanguage || body.preferredLanguage.trim().length === 0) {
      throw new BadRequestException("preferredLanguage is required");
    }

    return this.settingsService.updateUserSettings(user.id, {
      preferredLanguage: body.preferredLanguage
    });
  }
}
