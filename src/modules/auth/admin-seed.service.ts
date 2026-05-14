import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ROLE_NAME } from "../roles/role.constants";
import { RolesService } from "../roles/roles.service";
import { UsersService } from "../users/users.service";

@Injectable()
export class AdminSeedService implements OnModuleInit {
  private readonly logger = new Logger(AdminSeedService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly rolesService: RolesService,
    private readonly usersService: UsersService
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rolesService.ensureBaseRoles();

    const adminEmail = this.configService.get<string>("ADMIN_EMAIL");
    const adminPassword = this.configService.get<string>("ADMIN_PASSWORD");

    if (!adminEmail || !adminPassword) {
      this.logger.warn("ADMIN_EMAIL or ADMIN_PASSWORD not configured; admin seed skipped");
      return;
    }

    const existingAdmin = await this.usersService.findByEmail(adminEmail);

    if (existingAdmin) {
      return;
    }

    await this.usersService.createUser({
      email: adminEmail,
      password: adminPassword,
      displayName: "MeshFlow Admin",
      roles: [ROLE_NAME.ADMIN, ROLE_NAME.USER]
    });
  }
}
