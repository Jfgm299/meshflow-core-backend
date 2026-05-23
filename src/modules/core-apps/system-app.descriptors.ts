import { APP_TYPE, type AppType } from "../../database/schema/enums";
import type { AppManifestCollectionConfig } from "../app-manifest/app-manifest.types";
import { CORE_APP_ID, CORE_APP_VERSION, type CoreAppId } from "./core-app.constants";

export const SYSTEM_APP_RUNTIME_KIND = {
  CORE_MODULE: "core-module"
} as const;

export type SystemAppRuntimeKind =
  (typeof SYSTEM_APP_RUNTIME_KIND)[keyof typeof SYSTEM_APP_RUNTIME_KIND];

interface SystemAppCompatibilityDescriptor {
  core: string;
}

interface SystemAppServiceDescriptor {
  baseUrl: string;
  healthPath: string;
  openapiPath: string;
}

interface SystemAppSettingsDescriptor {
  schema: string;
}

interface SystemAppAutomationsDescriptor {
  manifest: string;
}

interface SystemAppRuntimeDescriptor {
  kind: SystemAppRuntimeKind;
  module: string;
}

export interface SystemAppManifestDescriptor {
  schemaVersion: string;
  id: CoreAppId;
  name: string;
  version: string;
  type: AppType;
  publisher: string;
  compatibility: SystemAppCompatibilityDescriptor;
  service: SystemAppServiceDescriptor;
  permissions: string[];
  settings: SystemAppSettingsDescriptor;
  collections: AppManifestCollectionConfig[];
  automations: SystemAppAutomationsDescriptor;
  core: true;
  runtime: SystemAppRuntimeDescriptor;
}

export interface SystemAppDescriptor {
  appId: CoreAppId;
  name: string;
  publisher: string;
  type: AppType;
  version: string;
  manifestUrl: string;
  manifest: SystemAppManifestDescriptor;
}

export const SYSTEM_APP_SETTINGS_SCHEMAS: Record<CoreAppId, Record<string, unknown>> = {
  [CORE_APP_ID.APP_STORE]: {
    type: "object",
    additionalProperties: false,
    properties: {}
  },
  [CORE_APP_ID.SETTINGS]: {
    type: "object",
    additionalProperties: false,
    properties: {}
  }
};

export const getSystemAppSettingsSchema = (appId: CoreAppId): Record<string, unknown> =>
  SYSTEM_APP_SETTINGS_SCHEMAS[appId];

const createSystemAppDescriptor = (
  appId: CoreAppId,
  name: string,
  module: string
): SystemAppDescriptor => {
  const manifestUrl = `internal://${appId}/manifest.json`;
  const baseUrl = `internal://${appId}`;

  return {
    appId,
    name,
    publisher: "meshflow",
    type: APP_TYPE.SYSTEM_CORE,
    version: CORE_APP_VERSION,
    manifestUrl,
    manifest: {
      schemaVersion: "1.0",
      id: appId,
      name,
      version: CORE_APP_VERSION,
      type: APP_TYPE.SYSTEM_CORE,
      publisher: "meshflow",
      compatibility: {
        core: ">=1.0.0"
      },
      service: {
        baseUrl,
        healthPath: "/health",
        openapiPath: "/docs-json"
      },
      permissions: [],
      settings: {
        schema: `internal://${appId}/settings.schema.json`
      },
      collections: [],
      automations: {
        manifest: `internal://${appId}/automations.json`
      },
      core: true,
      runtime: {
        kind: SYSTEM_APP_RUNTIME_KIND.CORE_MODULE,
        module
      }
    }
  };
};

export const SYSTEM_APP_DESCRIPTORS = [
  createSystemAppDescriptor(CORE_APP_ID.APP_STORE, "App Store", "AppStoreModule"),
  createSystemAppDescriptor(CORE_APP_ID.SETTINGS, "Settings", "SettingsModule")
] as const satisfies readonly SystemAppDescriptor[];

export type SystemAppId = (typeof SYSTEM_APP_DESCRIPTORS)[number]["appId"];
