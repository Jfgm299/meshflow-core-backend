export const USER_STATUS = {
  ACTIVE: "active",
  DISABLED: "disabled"
} as const;

export type UserStatus = (typeof USER_STATUS)[keyof typeof USER_STATUS];

export const APP_TYPE = {
  REMOTE_SERVICE: "remote-service",
  SYSTEM_CORE: "system-core"
} as const;

export type AppType = (typeof APP_TYPE)[keyof typeof APP_TYPE];

export const APP_VERSION_STATUS = {
  AVAILABLE: "available",
  DEPRECATED: "deprecated",
  BLOCKED: "blocked"
} as const;

export type AppVersionStatus = (typeof APP_VERSION_STATUS)[keyof typeof APP_VERSION_STATUS];

export const APP_INSTALLATION_STATUS = {
  INSTALLED: "installed",
  DISABLED: "disabled",
  UNINSTALLED: "uninstalled"
} as const;

export type AppInstallationStatus =
  (typeof APP_INSTALLATION_STATUS)[keyof typeof APP_INSTALLATION_STATUS];

export const SERVICE_TOKEN_STATUS = {
  ACTIVE: "active",
  REVOKED: "revoked"
} as const;

export type ServiceTokenStatus =
  (typeof SERVICE_TOKEN_STATUS)[keyof typeof SERVICE_TOKEN_STATUS];

export const APP_JOB_RUN_STATUS = {
  PENDING: "pending",
  RUNNING: "running",
  SUCCEEDED: "succeeded",
  FAILED: "failed",
  SKIPPED: "skipped"
} as const;

export type AppJobRunStatus =
  (typeof APP_JOB_RUN_STATUS)[keyof typeof APP_JOB_RUN_STATUS];

export const ACTOR_TYPE = {
  USER: "user",
  APP: "app",
  SYSTEM: "system"
} as const;

export type ActorType = (typeof ACTOR_TYPE)[keyof typeof ACTOR_TYPE];
