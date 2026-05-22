import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { AppRegistryModule } from "../app-registry/app-registry.module";
import { AppVersionPolicyModule } from "../app-version-policy/app-version-policy.module";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/roles.guard";
import { AppStoreController } from "./app-store.controller";

@Module({
  imports: [AppRegistryModule, AppVersionPolicyModule, JwtModule],
  controllers: [AppStoreController],
  providers: [JwtAuthGuard, RolesGuard]
})
export class AppStoreModule {}
