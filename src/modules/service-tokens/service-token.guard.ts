import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { AppPermissionsService } from "../app-permissions/app-permissions.service";
import { AUTH_HEADER, TOKEN_PREFIX } from "../auth/auth.constants";
import {
  REQUIRE_ACTIVE_APP_INSTALLATION_METADATA,
  REQUIRED_APP_SCOPES_METADATA
} from "./service-token.decorators";
import { ServiceTokensService } from "./service-tokens.service";
import type { ServiceAppContext } from "./service-token.types";

interface ServiceTokenRequest extends Request {
  serviceApp?: ServiceAppContext;
  params: {
    appId?: string;
    userId?: string;
  };
}

@Injectable()
export class ServiceTokenGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly serviceTokensService: ServiceTokensService,
    private readonly appPermissionsService: AppPermissionsService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ServiceTokenRequest>();
    const token = this.getBearerToken(request);
    const serviceApp = await this.serviceTokensService.validateBearerToken(token);
    const requiredScopes = this.getRequiredScopes(context);

    this.assertRouteAppMatchesToken(request.params.appId, serviceApp.appId);
    this.assertTokenHasRequiredScopes(serviceApp.scopes, requiredScopes);

    if (this.requiresActiveInstallation(context)) {
      const userId = request.params.userId;
      if (!userId) {
        throw new ForbiddenException("Active installation check requires user context");
      }
      await this.appPermissionsService.assertActiveInstallationForUser(serviceApp.appDefinitionId, userId);
      await this.appPermissionsService.assertScopesDeclaredByActiveInstallation(
        serviceApp.appDefinitionId,
        userId,
        requiredScopes
      );
    }

    request.serviceApp = serviceApp;
    return true;
  }

  private getBearerToken(request: ServiceTokenRequest): string {
    const authorization = request.headers[AUTH_HEADER.AUTHORIZATION];

    if (typeof authorization !== "string" || !authorization.startsWith(TOKEN_PREFIX.BEARER)) {
      throw new UnauthorizedException("Missing bearer token");
    }

    return authorization.slice(TOKEN_PREFIX.BEARER.length);
  }

  private getRequiredScopes(context: ExecutionContext): string[] {
    return (
      this.reflector.getAllAndOverride<string[]>(REQUIRED_APP_SCOPES_METADATA, [
        context.getHandler(),
        context.getClass()
      ]) ?? []
    );
  }

  private requiresActiveInstallation(context: ExecutionContext): boolean {
    return (
      this.reflector.getAllAndOverride<boolean>(REQUIRE_ACTIVE_APP_INSTALLATION_METADATA, [
        context.getHandler(),
        context.getClass()
      ]) ?? false
    );
  }

  private assertRouteAppMatchesToken(routeAppId: string | undefined, tokenAppId: string): void {
    if (routeAppId && routeAppId !== tokenAppId) {
      throw new ForbiddenException("Service token cannot access another app context");
    }
  }

  private assertTokenHasRequiredScopes(tokenScopes: string[], requiredScopes: string[]): void {
    const tokenScopeSet = new Set(tokenScopes);
    const missing = requiredScopes.filter((scope) => !tokenScopeSet.has(scope));

    if (missing.length > 0) {
      throw new ForbiddenException("Insufficient service token scope");
    }
  }
}
