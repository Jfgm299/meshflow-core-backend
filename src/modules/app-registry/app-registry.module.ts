import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { AppManifestModule } from "../app-manifest/app-manifest.module";
import { AppRegistryService } from "./app-registry.service";

@Module({
  imports: [DatabaseModule, AppManifestModule],
  providers: [AppRegistryService],
  exports: [AppRegistryService]
})
export class AppRegistryModule {}
