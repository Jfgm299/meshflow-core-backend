import type { ActorType } from "../../database/schema/enums";

export const AUDIT_ACTION = {
  APP_INSTALL: "app.install",
  APP_REINSTALL: "app.reinstall",
  APP_UPDATE: "app.update",
  APP_UNINSTALL: "app.uninstall",
  APP_JOB_RUN: "app.job.run",
  GATEWAY_REQUEST: "gateway.request",
  STORAGE_RECORD_CREATE: "storage.record.create",
  STORAGE_RECORD_UPDATE: "storage.record.update",
  STORAGE_RECORD_DELETE: "storage.record.delete"
} as const;

export type AuditAction = (typeof AUDIT_ACTION)[keyof typeof AUDIT_ACTION];

export const AUDIT_TARGET_TYPE = {
  APP_INSTALLATION: "app_installation",
  APP_RECORD: "app_record"
} as const;

export type AuditTargetType = (typeof AUDIT_TARGET_TYPE)[keyof typeof AUDIT_TARGET_TYPE];

export interface AuditLogInput {
  actorType: ActorType;
  actorId: string;
  action: AuditAction;
  targetType: AuditTargetType;
  targetId: string;
  metadata?: Record<string, unknown>;
}

export interface LifecycleAuditMetadataInput {
  appId: string;
  version?: string;
  fromVersion?: string;
  toVersion?: string;
  reactivated?: boolean;
  permissionDiff?: unknown;
  dataPreserved?: boolean;
  serviceTokensRevoked?: boolean;
  serviceTokensRevokedCount?: number;
  activeInstallationsRemaining?: number;
}

export interface StorageAuditMetadataInput {
  appId: string;
  userId: string;
  collection: string;
}

export interface GatewayAuditMetadataInput {
  appId: string;
  appVersion: string;
  method: string;
  remoteStatus: number;
  requestId: string;
}

export interface AppJobRunAuditMetadataInput {
  appId: string;
  appVersion: string;
  jobId: string;
  runId: string;
  runKey: string;
  remoteStatus?: number | null;
  requestId: string;
}
