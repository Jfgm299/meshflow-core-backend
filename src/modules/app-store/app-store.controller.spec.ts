import { ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AppVersionPolicyStartupService } from "../app-version-policy/app-version-policy-startup.service";
import { AppRegistryService } from "../app-registry/app-registry.service";
import { RolesGuard } from "../auth/roles.guard";
import { ROLE_NAME } from "../roles/role.constants";
import { AppStoreController } from "./app-store.controller";
import type { ExecutionContext } from "@nestjs/common";
import type { AppVersionPolicyStartupResult } from "../app-version-policy/app-version-policy-startup.service";
import type { RoleName } from "../roles/role.constants";

type MockAppRegistryService = Pick<AppRegistryService, "listCatalogApps" | "syncConfiguredSources">;
type MockAppVersionPolicyStartupService = Pick<AppVersionPolicyStartupService, "runStartupPolicy">;

describe("AppStoreController", () => {
  let appRegistryService: jest.Mocked<MockAppRegistryService>;
  let appVersionPolicyStartupService: jest.Mocked<MockAppVersionPolicyStartupService>;
  let controller: AppStoreController;

  beforeEach(() => {
    appRegistryService = {
      listCatalogApps: jest.fn(),
      syncConfiguredSources: jest.fn()
    };
    appVersionPolicyStartupService = {
      runStartupPolicy: jest.fn()
    };
    controller = new AppStoreController(
      appRegistryService as unknown as AppRegistryService,
      appVersionPolicyStartupService as unknown as AppVersionPolicyStartupService
    );
  });

  it("runs the latest-only policy manually and returns phase counters", async () => {
    const policyResult: AppVersionPolicyStartupResult = {
      completed: true,
      syncResult: {
        syncedApps: 1,
        syncedVersions: 2,
        failedApps: []
      },
      forceUpdateResult: {
        scanned: 2,
        updated: 1,
        skippedLatest: 1,
        skippedNoLatest: 0,
        failed: 0,
        failures: []
      },
      deprecatedVersionsResult: {
        scannedAppDefinitions: 1,
        deprecatedVersions: 1,
        skippedLatestVersions: 1,
        skippedNoAvailableLatest: 0
      }
    };
    appVersionPolicyStartupService.runStartupPolicy.mockResolvedValue(policyResult);

    await expect(controller.runVersionPolicy()).resolves.toEqual(policyResult);
    expect(appVersionPolicyStartupService.runStartupPolicy).toHaveBeenCalledTimes(1);
  });

  it("allows admins to trigger the latest-only policy endpoint", () => {
    const guard = new RolesGuard(new Reflector());
    const context = createExecutionContext(controller.runVersionPolicy, [ROLE_NAME.ADMIN]);

    expect(guard.canActivate(context)).toBe(true);
  });

  it("rejects non-admin users from the latest-only policy endpoint", () => {
    const guard = new RolesGuard(new Reflector());
    const context = createExecutionContext(controller.runVersionPolicy, [ROLE_NAME.USER]);

    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });
});

function createExecutionContext(handler: () => Promise<AppVersionPolicyStartupResult>, roles: RoleName[]): ExecutionContext {
  return {
    getArgs: () => [],
    getArgByIndex: () => undefined,
    getClass: () => AppStoreController,
    getHandler: () => handler,
    getType: () => "http",
    switchToHttp: () => ({
      getRequest: () => ({
        user: { roles }
      }),
      getResponse: () => undefined,
      getNext: () => undefined
    }),
    switchToRpc: () => ({
      getContext: () => undefined,
      getData: () => undefined
    }),
    switchToWs: () => ({
      getClient: () => undefined,
      getData: () => undefined,
      getPattern: () => ""
    })
  } as ExecutionContext;
}
