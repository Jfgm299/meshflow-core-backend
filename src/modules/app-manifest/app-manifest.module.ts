import { Module } from "@nestjs/common";
import { AppManifestService } from "./app-manifest.service";

@Module({
  providers: [AppManifestService],
  exports: [AppManifestService]
})
export class AppManifestModule {}
