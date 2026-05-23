export interface AppManifestServiceConfig {
  baseUrl: string;
  healthPath: string;
  openapiPath: string;
}

export interface AppManifestSettingsConfig {
  schema: string;
}

export interface AppManifestCollectionConfig {
  name: string;
  schema: string;
}

export interface AppManifestAutomationsConfig {
  manifest: string;
}

export interface AppManifestCompatibilityConfig {
  core: string;
}

export const APP_MANIFEST_JOB_METHOD = {
  POST: "POST"
} as const;

export type AppManifestJobMethod = (typeof APP_MANIFEST_JOB_METHOD)[keyof typeof APP_MANIFEST_JOB_METHOD];

export const APP_MANIFEST_JOB_SCHEDULE_TYPE = {
  DAILY: "daily"
} as const;

export type AppManifestJobScheduleType =
  (typeof APP_MANIFEST_JOB_SCHEDULE_TYPE)[keyof typeof APP_MANIFEST_JOB_SCHEDULE_TYPE];

export interface AppManifestJobScheduleConfig {
  type: AppManifestJobScheduleType;
  time: string;
  timezone: string;
}

export interface AppManifestJobConfig {
  id: string;
  name: string;
  path: string;
  method: AppManifestJobMethod;
  schedule: AppManifestJobScheduleConfig;
  enabled: boolean;
  timeoutMs?: number;
}

export interface AppManifest {
  schemaVersion: string;
  id: string;
  name: string;
  version: string;
  type: "remote-service";
  publisher: string;
  compatibility: AppManifestCompatibilityConfig;
  service: AppManifestServiceConfig;
  permissions: string[];
  settings: AppManifestSettingsConfig;
  collections: AppManifestCollectionConfig[];
  automations: AppManifestAutomationsConfig;
  jobs?: AppManifestJobConfig[];
}

export interface ResolvedAppCollectionSchema {
  name: string;
  schema: Record<string, unknown>;
}

export interface ResolvedAppSettingsSchema {
  schemaUrl: string;
  schema: Record<string, unknown>;
}

export interface ResolvedAppManifest {
  manifest: AppManifest;
  settingsSchema: ResolvedAppSettingsSchema;
  collectionSchemas: ResolvedAppCollectionSchema[];
}
