import { Module } from "@nestjs/common";
import { AppInstallationsModule } from "../app-installations/app-installations.module";
import { AppRegistryModule } from "../app-registry/app-registry.module";
import { AppVersionPolicyStartupService } from "./app-version-policy-startup.service";

@Module({
  imports: [AppRegistryModule, AppInstallationsModule],
  providers: [AppVersionPolicyStartupService],
  exports: [AppVersionPolicyStartupService]
})
export class AppVersionPolicyModule {}
