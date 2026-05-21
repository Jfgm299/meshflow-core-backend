export const PERMISSION_DIFF_KIND = {
  ADDED: "added",
  REMOVED: "removed",
  UNCHANGED: "unchanged"
} as const;

export type PermissionDiffKind = (typeof PERMISSION_DIFF_KIND)[keyof typeof PERMISSION_DIFF_KIND];

export interface PermissionDiff {
  added: string[];
  removed: string[];
  unchanged: string[];
}

export interface InstalledAppView {
  installationId: string;
  appId: string;
  name: string;
  publisher: string;
  isCore: boolean;
  status: string;
  version: string;
  installedAt: Date;
  updatedAt: Date;
  uninstalledAt: Date | null;
  updateAvailable: boolean;
  latestVersion: string;
}

export interface AppLifecycleResult {
  installation: InstalledAppView;
}

export interface AppUpdateResult extends AppLifecycleResult {
  permissionDiff: PermissionDiff;
}

export interface ForceUpdateInstalledAppsFailure {
  installationId: string;
  appId: string;
  reason: string;
}

export interface ForceUpdateInstalledAppsResult {
  scanned: number;
  updated: number;
  skippedLatest: number;
  skippedNoLatest: number;
  failed: number;
  failures: ForceUpdateInstalledAppsFailure[];
}
