export const CORE_APP_ID = {
  APP_STORE: "app-store",
  SETTINGS: "settings"
} as const;

export type CoreAppId = (typeof CORE_APP_ID)[keyof typeof CORE_APP_ID];

export const CORE_APP_VERSION = "1.0.0";
