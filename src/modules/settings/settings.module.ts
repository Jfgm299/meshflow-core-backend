import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { DatabaseModule } from "../../database/database.module";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { SettingsController } from "./settings.controller";
import { SettingsService } from "./settings.service";

@Module({
  imports: [DatabaseModule, JwtModule],
  controllers: [SettingsController],
  providers: [SettingsService, JwtAuthGuard]
})
export class SettingsModule {}
