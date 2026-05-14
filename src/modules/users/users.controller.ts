import { BadRequestException, Body, Controller, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiCreatedResponse, ApiTags } from "@nestjs/swagger";
import { Roles } from "../auth/roles.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/roles.guard";
import { ROLE_NAME } from "../roles/role.constants";
import { UsersService, type UserPublicProfile } from "./users.service";

interface CreateUserRequestBody {
  email?: string;
  password?: string;
  displayName?: string;
}

@ApiTags("users")
@Controller("users")
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Post()
  @ApiBearerAuth()
  @ApiCreatedResponse({ description: "User created" })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(ROLE_NAME.ADMIN)
  async createUser(@Body() body: CreateUserRequestBody): Promise<UserPublicProfile> {
    if (!body.email || !body.password) {
      throw new BadRequestException("email and password are required");
    }

    return this.usersService.createUser({
      email: body.email,
      password: body.password,
      displayName: body.displayName
    });
  }
}
