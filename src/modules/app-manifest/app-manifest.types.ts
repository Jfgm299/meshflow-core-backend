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
}

export interface ResolvedAppCollectionSchema {
  name: string;
  schema: Record<string, unknown>;
}

export interface ResolvedAppManifest {
  manifest: AppManifest;
  collectionSchemas: ResolvedAppCollectionSchema[];
}
