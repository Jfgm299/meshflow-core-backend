import type {
  GatewayAuditMetadataInput,
  LifecycleAuditMetadataInput,
  StorageAuditMetadataInput
} from "./audit.types";

export function buildLifecycleAuditMetadata(input: LifecycleAuditMetadataInput): Record<string, unknown> {
  return compactObject({
    appId: input.appId,
    version: input.version,
    fromVersion: input.fromVersion,
    toVersion: input.toVersion,
    reactivated: input.reactivated,
    permissionDiff: input.permissionDiff,
    dataPreserved: input.dataPreserved,
    serviceTokensRevoked: input.serviceTokensRevoked,
    serviceTokensRevokedCount: input.serviceTokensRevokedCount,
    activeInstallationsRemaining: input.activeInstallationsRemaining
  });
}

export function buildStorageAuditMetadata(input: StorageAuditMetadataInput): Record<string, unknown> {
  return {
    appId: input.appId,
    userId: input.userId,
    collection: input.collection
  };
}

export function buildGatewayAuditMetadata(input: GatewayAuditMetadataInput): Record<string, unknown> {
  return {
    appId: input.appId,
    appVersion: input.appVersion,
    method: input.method,
    remoteStatus: input.remoteStatus,
    requestId: input.requestId
  };
}

function compactObject(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
}
