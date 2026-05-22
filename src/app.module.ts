import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { configuration } from "./config/configuration";
import { validateEnvironment } from "./config/env.validation";
import { DatabaseModule } from "./database/database.module";
import { AppInstallationsModule } from "./modules/app-installations/app-installations.module";
import { AppGatewayModule } from "./modules/app-gateway/app-gateway.module";
import { AppJobsModule } from "./modules/app-jobs/app-jobs.module";
import { AppStorageModule } from "./modules/app-storage/app-storage.module";
import { AppStoreModule } from "./modules/app-store/app-store.module";
import { AppVersionPolicyModule } from "./modules/app-version-policy/app-version-policy.module";
import { AuditModule } from "./modules/audit/audit.module";
import { AuthModule } from "./modules/auth/auth.module";
import { CoreAppsModule } from "./modules/core-apps/core-apps.module";
import { HealthModule } from "./modules/health/health.module";
import { AppPermissionsModule } from "./modules/app-permissions/app-permissions.module";
import { SettingsModule } from "./modules/settings/settings.module";
import { ServiceTokensModule } from "./modules/service-tokens/service-tokens.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validate: validateEnvironment
    }),
    DatabaseModule,
    AuditModule,
    AppPermissionsModule,
    ServiceTokensModule,
    AppGatewayModule,
    AppJobsModule,
    AppStorageModule,
    AppStoreModule,
    AppInstallationsModule,
    AppVersionPolicyModule,
    CoreAppsModule,
    AuthModule,
    SettingsModule,
    HealthModule
  ]
})
export class AppModule {}
