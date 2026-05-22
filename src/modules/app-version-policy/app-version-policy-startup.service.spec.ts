import { AppVersionPolicyStartupService } from "./app-version-policy-startup.service";
import type { AppInstallationsService } from "../app-installations/app-installations.service";
import type { ForceUpdateInstalledAppsResult } from "../app-installations/app-installations.types";
import type { AppRegistryService } from "../app-registry/app-registry.service";
import type { DeprecatedVersionsResult, RegistrySyncResult } from "../app-registry/app-registry.types";

type MockAppRegistryService = Pick<AppRegistryService, "syncConfiguredSources" | "deprecateNonLatestVersions">;
type MockAppInstallationsService = Pick<AppInstallationsService, "updateAllInstalledToLatest">;

describe("AppVersionPolicyStartupService", () => {
  let appRegistryService: jest.Mocked<MockAppRegistryService>;
  let appInstallationsService: jest.Mocked<MockAppInstallationsService>;
  let service: AppVersionPolicyStartupService;
  let logSpy: jest.SpyInstance<void, [message?: unknown, ...optionalParams: unknown[]]>;
  let warnSpy: jest.SpyInstance<void, [message?: unknown, ...optionalParams: unknown[]]>;
  let errorSpy: jest.SpyInstance<void, [message?: unknown, ...optionalParams: unknown[]]>;

  beforeEach(() => {
    appRegistryService = {
      syncConfiguredSources: jest.fn<Promise<RegistrySyncResult>, []>(),
      deprecateNonLatestVersions: jest.fn<Promise<DeprecatedVersionsResult>, []>()
    };
    appInstallationsService = {
      updateAllInstalledToLatest: jest.fn<Promise<ForceUpdateInstalledAppsResult>, []>()
    };
    service = new AppVersionPolicyStartupService(
      appRegistryService as unknown as AppRegistryService,
      appInstallationsService as unknown as AppInstallationsService
    );
    logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
    warnSpy = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    logSpy.mockRestore();
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it("runs registry sync, force-update, and deprecation in order on bootstrap", async () => {
    appRegistryService.syncConfiguredSources.mockResolvedValue(createRegistrySyncResult());
    appInstallationsService.updateAllInstalledToLatest.mockResolvedValue(createForceUpdateResult());
    appRegistryService.deprecateNonLatestVersions.mockResolvedValue(createDeprecatedVersionsResult());

    await service.onApplicationBootstrap();

    expect(appRegistryService.syncConfiguredSources).toHaveBeenCalledTimes(1);
    expect(appInstallationsService.updateAllInstalledToLatest).toHaveBeenCalledTimes(1);
    expect(appRegistryService.deprecateNonLatestVersions).toHaveBeenCalledTimes(1);
    expect(invocationOrderOf(appRegistryService.syncConfiguredSources)).toBeLessThan(
      invocationOrderOf(appInstallationsService.updateAllInstalledToLatest)
    );
    expect(invocationOrderOf(appInstallationsService.updateAllInstalledToLatest)).toBeLessThan(
      invocationOrderOf(appRegistryService.deprecateNonLatestVersions)
    );
  });

  it("stops before force-update and deprecation when registry sync rejects", async () => {
    appRegistryService.syncConfiguredSources.mockRejectedValue(new Error("registry unavailable"));

    await service.onApplicationBootstrap();

    expect(appInstallationsService.updateAllInstalledToLatest).not.toHaveBeenCalled();
    expect(appRegistryService.deprecateNonLatestVersions).not.toHaveBeenCalled();
  });

  it("stops before force-update and deprecation when registry sync reports failed apps", async () => {
    appRegistryService.syncConfiguredSources.mockResolvedValue({
      syncedApps: 0,
      syncedVersions: 0,
      failedApps: [{ appId: "calendar", reason: "manifest invalid" }]
    });

    await service.onApplicationBootstrap();

    expect(appInstallationsService.updateAllInstalledToLatest).not.toHaveBeenCalled();
    expect(appRegistryService.deprecateNonLatestVersions).not.toHaveBeenCalled();
  });

  it("does not deprecate when force-update rejects", async () => {
    appRegistryService.syncConfiguredSources.mockResolvedValue(createRegistrySyncResult());
    appInstallationsService.updateAllInstalledToLatest.mockRejectedValue(new Error("database unavailable"));

    await service.onApplicationBootstrap();

    expect(appRegistryService.syncConfiguredSources).toHaveBeenCalledTimes(1);
    expect(appInstallationsService.updateAllInstalledToLatest).toHaveBeenCalledTimes(1);
    expect(appRegistryService.deprecateNonLatestVersions).not.toHaveBeenCalled();
  });

  it("reports partial force-update failures and still deprecates after the force-update phase completes", async () => {
    appRegistryService.syncConfiguredSources.mockResolvedValue(createRegistrySyncResult());
    appInstallationsService.updateAllInstalledToLatest.mockResolvedValue({
      scanned: 1,
      updated: 0,
      skippedLatest: 0,
      skippedNoLatest: 0,
      failed: 1,
      failures: [{ installationId: "installation-1", appId: "calendar", reason: "healthcheck failed" }]
    });
    appRegistryService.deprecateNonLatestVersions.mockResolvedValue(createDeprecatedVersionsResult());

    await service.onApplicationBootstrap();

    expect(appRegistryService.deprecateNonLatestVersions).toHaveBeenCalledTimes(1);
    expect(invocationOrderOf(appInstallationsService.updateAllInstalledToLatest)).toBeLessThan(
      invocationOrderOf(appRegistryService.deprecateNonLatestVersions)
    );
  });

  it("awaits force-update completion before deprecating non-latest versions", async () => {
    appRegistryService.syncConfiguredSources.mockResolvedValue(createRegistrySyncResult());
    appInstallationsService.updateAllInstalledToLatest.mockImplementation(async () => {
      await Promise.resolve();
      return createForceUpdateResult();
    });
    appRegistryService.deprecateNonLatestVersions.mockResolvedValue(createDeprecatedVersionsResult());

    await service.onApplicationBootstrap();

    expect(invocationOrderOf(appInstallationsService.updateAllInstalledToLatest)).toBeLessThan(
      invocationOrderOf(appRegistryService.deprecateNonLatestVersions)
    );
  });
});

function createRegistrySyncResult(): RegistrySyncResult {
  return {
    syncedApps: 1,
    syncedVersions: 1,
    failedApps: []
  };
}

function createForceUpdateResult(): ForceUpdateInstalledAppsResult {
  return {
    scanned: 1,
    updated: 1,
    skippedLatest: 0,
    skippedNoLatest: 0,
    failed: 0,
    failures: []
  };
}

function createDeprecatedVersionsResult(): DeprecatedVersionsResult {
  return {
    scannedAppDefinitions: 1,
    deprecatedVersions: 1,
    skippedLatestVersions: 1,
    skippedNoAvailableLatest: 0
  };
}

interface InvocationOrderMock {
  mock: {
    invocationCallOrder: number[];
  };
}

function invocationOrderOf(mock: InvocationOrderMock): number {
  const [firstCallOrder] = mock.mock.invocationCallOrder;

  if (firstCallOrder === undefined) {
    throw new Error("Expected mock to have been called");
  }

  return firstCallOrder;
}
