import { createParamDecorator, SetMetadata } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import type { Request } from "express";
import type { ServiceAppContext } from "./service-token.types";

export const REQUIRED_APP_SCOPES_METADATA = "meshflow:required-app-scopes";
export const REQUIRE_ACTIVE_APP_INSTALLATION_METADATA = "meshflow:require-active-app-installation";

export const RequireAppScopes = (...scopes: string[]) => SetMetadata(REQUIRED_APP_SCOPES_METADATA, scopes);

export const RequireActiveAppInstallation = () => SetMetadata(REQUIRE_ACTIVE_APP_INSTALLATION_METADATA, true);

interface ServiceAppRequest extends Request {
  serviceApp?: ServiceAppContext;
}

export const CurrentServiceApp = createParamDecorator(
  (_data: unknown, context: ExecutionContext): ServiceAppContext | undefined => {
    const request = context.switchToHttp().getRequest<ServiceAppRequest>();
    return request.serviceApp;
  }
);
