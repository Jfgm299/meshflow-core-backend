export interface ServiceAppContext {
  appDefinitionId: string;
  appId: string;
  serviceTokenId: string;
  scopes: string[];
}

export interface IssuedServiceToken {
  token: string;
  serviceToken: {
    id: string;
    appDefinitionId: string;
    tokenHash: string;
    scopes: string[];
    status: string;
    expiresAt: Date | null;
    createdAt: Date;
    revokedAt: Date | null;
  };
}

export interface RevokeAppTokensResult {
  revoked: boolean;
  revokedCount: number;
  activeInstallationsRemaining: number;
}
