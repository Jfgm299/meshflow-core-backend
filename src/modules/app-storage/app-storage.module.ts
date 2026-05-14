import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { AppPermissionsModule } from "../app-permissions/app-permissions.module";
import { AuditModule } from "../audit/audit.module";
import { EventsModule } from "../events/events.module";
import { ServiceTokensModule } from "../service-tokens/service-tokens.module";
import { AppStorageController } from "./app-storage.controller";
import { AppStorageService } from "./app-storage.service";

@Module({
  imports: [DatabaseModule, AppPermissionsModule, AuditModule, EventsModule, ServiceTokensModule],
  controllers: [AppStorageController],
  providers: [AppStorageService]
})
export class AppStorageModule {}
