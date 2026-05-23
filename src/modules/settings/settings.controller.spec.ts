import { APP_TYPE } from "../../database/schema/enums";
import type { AuthenticatedUser } from "../auth/auth.types";
import { SettingsController } from "./settings.controller";
import type {
  ConfigurableAppSettingsDetail,
  ConfigurableAppSummary,
  SettingsService,
  UserSettingsProfile
} from "./settings.service";

type MockSettingsService = Pick<
  SettingsService,
  "getUserSettings" | "updateUserSettings" | "listConfigurableApps" | "getConfigurableAppSettings"
>;

describe("SettingsController", () => {
  const user: AuthenticatedUser = {
    id: "user-1",
    email: "user@test.local",
    roles: []
  };

  let settingsService: jest.Mocked<MockSettingsService>;
  let controller: SettingsController;

  beforeEach(() => {
    settingsService = {
      getUserSettings: jest.fn(),
      updateUserSettings: jest.fn(),
      listConfigurableApps: jest.fn(),
      getConfigurableAppSettings: jest.fn()
    };
    controller = new SettingsController(settingsService as unknown as SettingsService);
  });

  it("preserves get my settings behavior", async () => {
    const settings: UserSettingsProfile = { preferredLanguage: "en" };
    settingsService.getUserSettings.mockResolvedValue(settings);

    await expect(controller.getMySettings(user)).resolves.toEqual(settings);
    expect(settingsService.getUserSettings).toHaveBeenCalledWith("user-1");
  });

  it("lists configurable apps for the authenticated user only", async () => {
    const apps: ConfigurableAppSummary[] = [
      {
        appId: "settings",
        name: "Settings",
        type: APP_TYPE.SYSTEM_CORE,
        installedVersion: "1.3.0",
        isCore: true,
        settingsAvailable: true,
        settingsSchema: {
          schemaUrl: "internal://settings/settings.schema.json",
          schemaHash: "settings-hash",
          schemaJson: { type: "object" }
        }
      }
    ];
    settingsService.listConfigurableApps.mockResolvedValue(apps);

    await expect(controller.listConfigurableApps(user)).resolves.toEqual(apps);
    expect(settingsService.listConfigurableApps).toHaveBeenCalledWith("user-1");
  });

  it("gets configurable app detail for the authenticated user and app id", async () => {
    const detail: ConfigurableAppSettingsDetail = {
      app: {
        appId: "settings",
        name: "Settings",
        type: APP_TYPE.SYSTEM_CORE,
        installedVersion: "1.3.0",
        isCore: true
      },
      settingsSchema: {
        schemaUrl: "internal://settings/settings.schema.json",
        schemaHash: "settings-hash",
        schemaJson: { type: "object" }
      },
      settingsJson: {}
    };
    settingsService.getConfigurableAppSettings.mockResolvedValue(detail);

    await expect(controller.getConfigurableAppSettings(user, "settings")).resolves.toEqual(detail);
    expect(settingsService.getConfigurableAppSettings).toHaveBeenCalledWith("user-1", "settings");
  });
});
