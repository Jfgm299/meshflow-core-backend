import { Body, Controller, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiBody, ApiCreatedResponse, ApiTags } from "@nestjs/swagger";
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
  @ApiBody({ type: CreateUserRequestDto })
  @ApiCreatedResponse({ description: "User created" })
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
