export const AUDIT_ACTION = {
  APP_INSTALL: "app.install",
  APP_UPDATE: "app.update",
  APP_UNINSTALL: "app.uninstall"
} as const;

export type AuditAction = (typeof AUDIT_ACTION)[keyof typeof AUDIT_ACTION];

export const AUDIT_TARGET_TYPE = {
  APP_INSTALLATION: "app_installation"
} as const;

export type AuditTargetType = (typeof AUDIT_TARGET_TYPE)[keyof typeof AUDIT_TARGET_TYPE];

export interface AuditLogInput {
  actorType: string;
  actorId: string;
  action: AuditAction;
  targetType: AuditTargetType;
  targetId: string;
  metadata: Record<string, unknown>;
}
