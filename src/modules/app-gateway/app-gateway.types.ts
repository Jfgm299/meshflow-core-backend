import type { Request } from "express";
import type { AuthenticatedUser } from "../auth/auth.types";

export const APP_GATEWAY_HEADER = {
  USER_ID: "x-meshflow-user-id",
  INSTALLATION_ID: "x-meshflow-installation-id",
  APP_ID: "x-meshflow-app-id",
  REQUEST_ID: "x-meshflow-request-id",
  APP_VERSION: "x-meshflow-app-version",
  JOB_ID: "x-meshflow-job-id"
} as const;

export const APP_GATEWAY_METHOD = {
  GET: "GET",
  HEAD: "HEAD",
  POST: "POST",
  PUT: "PUT",
  PATCH: "PATCH",
  DELETE: "DELETE",
  OPTIONS: "OPTIONS"
} as const;

export type AppGatewayMethod = (typeof APP_GATEWAY_METHOD)[keyof typeof APP_GATEWAY_METHOD];

export interface AppGatewayRequest extends Request {
  user?: AuthenticatedUser;
  body: unknown;
}

export interface AppGatewayRouteParams {
  appId: string;
}

export interface AppGatewayInstallationContext {
  installationId: string;
  appId: string;
  appDefinitionId: string;
  appVersionId: string;
  appVersion: string;
  userId: string;
  baseUrl: string;
}

export interface AppGatewayForwardResult {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}
