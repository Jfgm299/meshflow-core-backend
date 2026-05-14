import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { AppPermissionsModule } from "../app-permissions/app-permissions.module";
import { ServiceTokenGuard } from "./service-token.guard";
import { ServiceTokensService } from "./service-tokens.service";

@Module({
  imports: [DatabaseModule, AppPermissionsModule],
  providers: [ServiceTokensService, ServiceTokenGuard],
  exports: [ServiceTokensService, ServiceTokenGuard]
})
export class ServiceTokensModule {}
