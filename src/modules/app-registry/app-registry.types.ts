export interface RegistryAppEntry {
  id: string;
  latestVersion: string;
  manifestUrl: string;
  packageUrl: string;
  checksum: string;
}

export interface AppRegistryDocument {
  schemaVersion: string;
  apps: RegistryAppEntry[];
}

export interface RegistrySyncResult {
  syncedApps: number;
  syncedVersions: number;
  failedApps: RegistrySyncFailure[];
}

export interface RegistrySyncFailure {
  appId: string;
  reason: string;
}

export interface DeprecatedVersionsResult {
  scannedAppDefinitions: number;
  deprecatedVersions: number;
  skippedLatestVersions: number;
  skippedNoAvailableLatest: number;
}

export interface CatalogAppVersionView {
  version: string;
  status: string;
  baseUrl: string;
  healthPath: string;
  openapiPath: string;
}

export interface CatalogAppView {
  id: string;
  appId: string;
  name: string;
  publisher: string;
  type: string;
  isCore: boolean;
  versions: CatalogAppVersionView[];
}
