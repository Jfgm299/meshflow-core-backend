import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { CoreAppsService } from "./core-apps.service";

@Module({
  imports: [DatabaseModule],
  providers: [CoreAppsService],
  exports: [CoreAppsService]
})
export class CoreAppsModule {}
