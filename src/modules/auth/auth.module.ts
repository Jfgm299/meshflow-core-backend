import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { DatabaseModule } from "../../database/database.module";
import { SecurityModule } from "../../common/security/security.module";
import { CoreAppsModule } from "../core-apps/core-apps.module";
import { RolesModule } from "../roles/roles.module";
import { UsersModule } from "../users/users.module";
import { AdminSeedService } from "./admin-seed.service";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { JwtAuthGuard } from "./jwt-auth.guard";
import { RolesGuard } from "./roles.guard";

@Module({
  imports: [DatabaseModule, JwtModule, RolesModule, SecurityModule, CoreAppsModule, UsersModule],
  controllers: [AuthController],
  providers: [AuthService, AdminSeedService, JwtAuthGuard, RolesGuard],
  exports: [AuthService, JwtAuthGuard, RolesGuard]
})
export class AuthModule {}
