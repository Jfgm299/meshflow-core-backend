import { Injectable } from "@nestjs/common";
import { StructuredLogger } from "../../common/logging/structured-logger";
import { AppInstallationsService } from "../app-installations/app-installations.service";
import { AppRegistryService } from "../app-registry/app-registry.service";
import type { OnApplicationBootstrap } from "@nestjs/common";
import type { ForceUpdateInstalledAppsResult } from "../app-installations/app-installations.types";
import type { DeprecatedVersionsResult, RegistrySyncResult } from "../app-registry/app-registry.types";

export const APP_VERSION_POLICY_PHASE = {
  REGISTRY_SYNC: "registry-sync",
  FORCE_UPDATE: "force-update",
  DEPRECATION: "deprecation"
} as const;

export type AppVersionPolicyPhase = (typeof APP_VERSION_POLICY_PHASE)[keyof typeof APP_VERSION_POLICY_PHASE];

export interface AppVersionPolicyStartupResult {
  completed: boolean;
  syncResult?: RegistrySyncResult;
  forceUpdateResult?: ForceUpdateInstalledAppsResult;
  deprecatedVersionsResult?: DeprecatedVersionsResult;
  stoppedAt?: AppVersionPolicyPhase;
  reason?: string;
}

@Injectable()
export class AppVersionPolicyStartupService implements OnApplicationBootstrap {
  private readonly logger = new StructuredLogger(AppVersionPolicyStartupService.name);

  constructor(
    private readonly appRegistryService: AppRegistryService,
    private readonly appInstallationsService: AppInstallationsService
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.runStartupPolicy();
  }

  async runStartupPolicy(): Promise<AppVersionPolicyStartupResult> {
    this.logger.info({
      event: "app-version-policy.startup.started",
      message: "Started app version policy startup orchestration"
    });

    const syncResult = await this.syncRegistrySources();
    if (!syncResult.completed || !syncResult.result) {
      return this.stopAfterFailure(APP_VERSION_POLICY_PHASE.REGISTRY_SYNC, syncResult.reason);
    }

    if (syncResult.result.failedApps.length > 0) {
      this.logger.warn({
        event: "app-version-policy.startup.registry-sync.failed",
        message: "Registry sync reported failed apps; skipping force-update and deprecation",
        details: syncResult.result
      });

      return {
        completed: false,
        syncResult: syncResult.result,
        stoppedAt: APP_VERSION_POLICY_PHASE.REGISTRY_SYNC,
        reason: "Registry sync reported failed apps"
      };
    }

    const forceUpdateResult = await this.forceUpdateInstallations();
    if (!forceUpdateResult.completed || !forceUpdateResult.result) {
      return this.stopAfterFailure(APP_VERSION_POLICY_PHASE.FORCE_UPDATE, forceUpdateResult.reason, syncResult.result);
    }

    if (forceUpdateResult.result.failed > 0) {
      this.logger.warn({
        event: "app-version-policy.startup.force-update.partial-failure",
        message: "Force-update completed with failed installations; continuing with deprecation after reporting",
        details: forceUpdateResult.result
      });
    }

    const deprecatedVersionsResult = await this.deprecateNonLatestVersions();
    if (!deprecatedVersionsResult.completed || !deprecatedVersionsResult.result) {
      return this.stopAfterFailure(
        APP_VERSION_POLICY_PHASE.DEPRECATION,
        deprecatedVersionsResult.reason,
        syncResult.result,
        forceUpdateResult.result
      );
    }

    const result: AppVersionPolicyStartupResult = {
      completed: true,
      syncResult: syncResult.result,
      forceUpdateResult: forceUpdateResult.result,
      deprecatedVersionsResult: deprecatedVersionsResult.result
    };

    this.logger.info({
      event: "app-version-policy.startup.completed",
      message: "Completed app version policy startup orchestration",
      details: result
    });

    return result;
  }

  private async syncRegistrySources(): Promise<StartupPhaseResult<RegistrySyncResult>> {
    try {
      const result = await this.appRegistryService.syncConfiguredSources();
      this.logger.info({
        event: "app-version-policy.startup.registry-sync.completed",
        message: "Completed registry sync for startup policy",
        details: result
      });
      return { completed: true, result };
    } catch (error) {
      const reason = this.getErrorMessage(error);
      this.logger.error({
        event: "app-version-policy.startup.registry-sync.failed",
        message: "Registry sync failed during startup policy; skipping later phases",
        details: { reason }
      });
      return { completed: false, reason };
    }
  }

  private async forceUpdateInstallations(): Promise<StartupPhaseResult<ForceUpdateInstalledAppsResult>> {
    try {
      const result = await this.appInstallationsService.updateAllInstalledToLatest();
      this.logger.info({
        event: "app-version-policy.startup.force-update.completed",
        message: "Completed installation force-update for startup policy",
        details: result
      });
      return { completed: true, result };
    } catch (error) {
      const reason = this.getErrorMessage(error);
      this.logger.error({
        event: "app-version-policy.startup.force-update.failed",
        message: "Installation force-update failed during startup policy; skipping deprecation",
        details: { reason }
      });
      return { completed: false, reason };
    }
  }

  private async deprecateNonLatestVersions(): Promise<StartupPhaseResult<DeprecatedVersionsResult>> {
    try {
      const result = await this.appRegistryService.deprecateNonLatestVersions();
      this.logger.info({
        event: "app-version-policy.startup.deprecation.completed",
        message: "Completed non-latest version deprecation for startup policy",
        details: result
      });
      return { completed: true, result };
    } catch (error) {
      const reason = this.getErrorMessage(error);
      this.logger.error({
        event: "app-version-policy.startup.deprecation.failed",
        message: "Non-latest version deprecation failed during startup policy",
        details: { reason }
      });
      return { completed: false, reason };
    }
  }

  private stopAfterFailure(
    stoppedAt: AppVersionPolicyPhase,
    reason = "Unknown startup policy failure",
    syncResult?: RegistrySyncResult,
    forceUpdateResult?: ForceUpdateInstalledAppsResult
  ): AppVersionPolicyStartupResult {
    this.logger.warn({
      event: "app-version-policy.startup.stopped",
      message: "Stopped app version policy startup orchestration before all phases completed",
      details: { stoppedAt, reason }
    });

    const result: AppVersionPolicyStartupResult = {
      completed: false,
      stoppedAt,
      reason
    };

    if (syncResult) {
      result.syncResult = syncResult;
    }

    if (forceUpdateResult) {
      result.forceUpdateResult = forceUpdateResult;
    }

    return result;
  }

  private getErrorMessage(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }

    return JSON.stringify(error);
  }
}

interface StartupPhaseResult<TResult> {
  completed: boolean;
  result?: TResult;
  reason?: string;
}
