import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { DatabaseModule } from "../../database/database.module";
import { AppManifestModule } from "../app-manifest/app-manifest.module";
import { AuditModule } from "../audit/audit.module";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { ServiceTokensModule } from "../service-tokens/service-tokens.module";
import { AppInstallationsController } from "./app-installations.controller";
import { AppInstallationsService } from "./app-installations.service";

@Module({
  imports: [DatabaseModule, AppManifestModule, AuditModule, ServiceTokensModule, JwtModule],
  controllers: [AppInstallationsController],
  providers: [AppInstallationsService, JwtAuthGuard],
  exports: [AppInstallationsService]
})
export class AppInstallationsModule {}
