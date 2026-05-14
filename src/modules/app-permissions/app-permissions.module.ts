import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { AppPermissionsService } from "./app-permissions.service";

@Module({
  imports: [DatabaseModule],
  providers: [AppPermissionsService],
  exports: [AppPermissionsService]
})
export class AppPermissionsModule {}
