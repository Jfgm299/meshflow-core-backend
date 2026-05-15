import { Body, Controller, Post, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOperation,
  ApiUnauthorizedResponse,
  ApiTags
} from "@nestjs/swagger";
import { Roles } from "../auth/roles.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/roles.guard";
import { ROLE_NAME } from "../roles/role.constants";
import { CreateUserRequestDto } from "./users.dto";
import { UsersService, type UserPublicProfile } from "./users.service";

@ApiTags("users")
@Controller("users")
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Post()
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Create a user as an administrator",
    description:
      "Admin-only user provisioning endpoint for staff/back-office flows. This is intentionally not the public self-registration flow; public sign-up happens through POST /auth/register."
  })
  @ApiBody({ type: CreateUserRequestDto })
  @ApiCreatedResponse({ description: "User account was created by an administrator." })
  @ApiBadRequestResponse({ description: "The user payload failed validation." })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  @ApiForbiddenResponse({ description: "The authenticated user is not an administrator." })
  @ApiConflictResponse({ description: "A user already exists for the provided email address." })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(ROLE_NAME.ADMIN)
  async createUser(@Body() body: CreateUserRequestDto): Promise<UserPublicProfile> {
    return this.usersService.createUser({
      email: body.email,
      password: body.password,
      displayName: body.displayName
    });
  }
}
