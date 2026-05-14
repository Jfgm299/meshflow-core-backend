import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { and, eq, isNull } from "drizzle-orm";
import { DatabaseService, type DatabaseTransaction } from "../../database/database.service";
import { appDefinitions, appInstallations, serviceTokens } from "../../database/schema";
import { APP_INSTALLATION_STATUS, SERVICE_TOKEN_STATUS } from "../../database/schema/enums";
import { AppPermissionsService } from "../app-permissions/app-permissions.service";
import type { IssuedServiceToken, RevokeAppTokensResult, ServiceAppContext } from "./service-token.types";

const SERVICE_TOKEN_PREFIX = "mfst_";
const SERVICE_TOKEN_RANDOM_BYTES = 32;

@Injectable()
export class ServiceTokensService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly appPermissionsService: AppPermissionsService
  ) {}

  async issueToken(input: { appId: string; scopes: string[]; expiresAt?: Date | null }): Promise<IssuedServiceToken> {
    const normalizedScopes = this.normalizeScopes(input.scopes);
    const definition = await this.appPermissionsService.getAppDefinition(input.appId);
    await this.appPermissionsService.assertAppHasAvailableVersion(definition.id);
    await this.appPermissionsService.assertScopesDeclaredByAvailableVersions(definition.id, normalizedScopes);

    const token = this.generatePlaintextToken();
    const tokenHash = this.hashToken(token);
    const [created] = await this.databaseService.db
      .insert(serviceTokens)
      .values({
        appDefinitionId: definition.id,
        tokenHash,
        scopes: normalizedScopes,
        expiresAt: input.expiresAt ?? null
      })
      .returning();

    if (!created) {
      throw new Error("Failed to issue service token");
    }

    return {
      token,
      serviceToken: {
        id: created.id,
        appDefinitionId: created.appDefinitionId,
        tokenHash: created.tokenHash,
        scopes: this.parseScopes(created.scopes),
        status: created.status,
        expiresAt: created.expiresAt,
        createdAt: created.createdAt,
        revokedAt: created.revokedAt
      }
    };
  }

  async validateBearerToken(token: string): Promise<ServiceAppContext> {
    if (!token.startsWith(SERVICE_TOKEN_PREFIX)) {
      throw new UnauthorizedException("Invalid service token");
    }

    const tokenHash = this.hashToken(token);
    const [row] = await this.databaseService.db
      .select({
        tokenId: serviceTokens.id,
        tokenHash: serviceTokens.tokenHash,
        scopes: serviceTokens.scopes,
        status: serviceTokens.status,
        expiresAt: serviceTokens.expiresAt,
        revokedAt: serviceTokens.revokedAt,
        appDefinitionId: appDefinitions.id,
        appId: appDefinitions.appId
      })
      .from(serviceTokens)
      .innerJoin(appDefinitions, eq(serviceTokens.appDefinitionId, appDefinitions.id))
      .where(eq(serviceTokens.tokenHash, tokenHash));

    if (!row || !this.hashesMatch(row.tokenHash, tokenHash)) {
      throw new UnauthorizedException("Invalid service token");
    }

    if (row.status !== SERVICE_TOKEN_STATUS.ACTIVE || row.revokedAt || this.isExpired(row.expiresAt)) {
      throw new UnauthorizedException("Inactive service token");
    }

    await this.appPermissionsService.assertAppHasAvailableVersion(row.appDefinitionId);

    return {
      appDefinitionId: row.appDefinitionId,
      appId: row.appId,
      serviceTokenId: row.tokenId,
      scopes: this.parseScopes(row.scopes)
    };
  }

  async revokeToken(tokenId: string): Promise<void> {
    await this.databaseService.db
      .update(serviceTokens)
      .set({ status: SERVICE_TOKEN_STATUS.REVOKED, revokedAt: new Date() })
      .where(eq(serviceTokens.id, tokenId));
  }

  async revokeForAppIfNoActiveInstallations(
    appDefinitionId: string,
    tx: DatabaseTransaction
  ): Promise<RevokeAppTokensResult> {
    const activeInstallations = await tx
      .select({ id: appInstallations.id })
      .from(appInstallations)
      .where(
        and(
          eq(appInstallations.appDefinitionId, appDefinitionId),
          eq(appInstallations.status, APP_INSTALLATION_STATUS.INSTALLED)
        )
      )
      .limit(1);

    if (activeInstallations.length > 0) {
      return { revoked: false, revokedCount: 0, activeInstallationsRemaining: activeInstallations.length };
    }

    const revokedRows = await tx
      .update(serviceTokens)
      .set({ status: SERVICE_TOKEN_STATUS.REVOKED, revokedAt: new Date() })
      .where(
        and(
          eq(serviceTokens.appDefinitionId, appDefinitionId),
          eq(serviceTokens.status, SERVICE_TOKEN_STATUS.ACTIVE),
          isNull(serviceTokens.revokedAt)
        )
      )
      .returning({ id: serviceTokens.id });

    return { revoked: revokedRows.length > 0, revokedCount: revokedRows.length, activeInstallationsRemaining: 0 };
  }

  hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  private generatePlaintextToken(): string {
    return `${SERVICE_TOKEN_PREFIX}${randomBytes(SERVICE_TOKEN_RANDOM_BYTES).toString("base64url")}`;
  }

  private normalizeScopes(scopes: string[]): string[] {
    return [...new Set(scopes.map((scope) => scope.trim()).filter((scope) => scope.length > 0))].sort();
  }

  private parseScopes(value: unknown): string[] {
    if (!Array.isArray(value)) {
      return [];
    }

    return value.filter((scope): scope is string => typeof scope === "string").sort();
  }

  private isExpired(expiresAt: Date | null): boolean {
    return expiresAt !== null && expiresAt.getTime() <= Date.now();
  }

  private hashesMatch(left: string, right: string): boolean {
    const leftBuffer = Buffer.from(left, "hex");
    const rightBuffer = Buffer.from(right, "hex");

    return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
  }
}
