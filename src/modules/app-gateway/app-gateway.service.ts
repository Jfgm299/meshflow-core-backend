import { randomUUID } from "node:crypto";
import { ForbiddenException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import { ERROR_CODE, type MeshFlowErrorResponse } from "../../common/errors/error-codes";
import { StructuredLogger } from "../../common/logging/structured-logger";
import { DatabaseService } from "../../database/database.service";
import { appDefinitions, appInstallations, appVersions } from "../../database/schema";
import { ACTOR_TYPE, APP_INSTALLATION_STATUS, APP_VERSION_STATUS } from "../../database/schema/enums";
import { buildGatewayAuditMetadata } from "../audit/audit-log-builders";
import { AuditService } from "../audit/audit.service";
import { AUDIT_ACTION, AUDIT_TARGET_TYPE } from "../audit/audit.types";
import { APP_GATEWAY_HEADER, APP_GATEWAY_METHOD } from "./app-gateway.types";
import type {
  AppGatewayForwardResult,
  AppGatewayInstallationContext,
  AppGatewayMethod,
  AppGatewayRequest
} from "./app-gateway.types";

const GATEWAY_TIMEOUT_MS = 1_500;

const FORWARDED_BODY_METHODS = new Set<string>([
  APP_GATEWAY_METHOD.POST,
  APP_GATEWAY_METHOD.PUT,
  APP_GATEWAY_METHOD.PATCH,
  APP_GATEWAY_METHOD.DELETE
]);

const AUDITED_GATEWAY_METHODS = new Set<string>([
  APP_GATEWAY_METHOD.POST,
  APP_GATEWAY_METHOD.PUT,
  APP_GATEWAY_METHOD.PATCH,
  APP_GATEWAY_METHOD.DELETE
]);

const SENSITIVE_REQUEST_HEADER_NAMES = new Set<string>([
  "authorization",
  "cookie",
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
  "proxy-authorization",
  "x-api-key",
  "api-key",
  "x-auth-token",
  "x-service-token",
  "service-token",
  "x-meshflow-service-token"
]);

const SENSITIVE_RESPONSE_HEADER_NAMES = new Set<string>([
  "set-cookie",
  "authorization",
  "proxy-authorization",
  "www-authenticate",
  "x-auth-token",
  "x-service-token",
  "service-token",
  "x-meshflow-service-token"
]);

const TOKEN_LIKE_PATTERN = /mfst_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const SERVICE_TOKEN_FIELD_PATTERN = /("serviceToken"\s*:\s*")[^"]+(")/gi;
const SECRET_FIELD_PATTERN = /("(?:password|secret|dbSecret|databaseUrl)"\s*:\s*")[^"]+(")/gi;

interface GatewayRequestBody {
  body: BodyInit | undefined;
}

@Injectable()
export class AppGatewayService {
  private readonly logger = new StructuredLogger(AppGatewayService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly auditService: AuditService
  ) {}

  async forward(appId: string, userId: string, request: AppGatewayRequest): Promise<AppGatewayForwardResult> {
    const context = await this.resolveInstalledAppContext(appId, userId);
    const requestId = this.resolveRequestId(request);
    const method = this.resolveMethod(request.method);
    const targetUrl = this.buildTargetUrl(context.baseUrl, appId, request.originalUrl ?? request.url);
    const body = await this.resolveBody(request, method);
    const headers = this.buildForwardHeaders(request, context, requestId, body.body);

    const response = await this.fetchRemote(targetUrl, { method, headers, body: body.body });

    if (AUDITED_GATEWAY_METHODS.has(method)) {
      await this.auditService.record({
        actorType: ACTOR_TYPE.USER,
        actorId: userId,
        action: AUDIT_ACTION.GATEWAY_REQUEST,
        targetType: AUDIT_TARGET_TYPE.APP_INSTALLATION,
        targetId: context.installationId,
        metadata: buildGatewayAuditMetadata({
          appId: context.appId,
          appVersion: context.appVersion,
          method,
          remoteStatus: response.status,
          requestId
        })
      });
    }

    return response;
  }

  private async resolveInstalledAppContext(appId: string, userId: string): Promise<AppGatewayInstallationContext> {
    const [row] = await this.databaseService.db
      .select({
        installationId: appInstallations.id,
        appDefinitionId: appDefinitions.id,
        appVersionId: appVersions.id,
        appId: appDefinitions.appId,
        userId: appInstallations.userId,
        appVersion: appVersions.version,
        baseUrl: appVersions.baseUrl
      })
      .from(appInstallations)
      .innerJoin(appDefinitions, eq(appInstallations.appDefinitionId, appDefinitions.id))
      .innerJoin(appVersions, eq(appInstallations.appVersionId, appVersions.id))
      .where(
        and(
          eq(appDefinitions.appId, appId),
          eq(appInstallations.userId, userId),
          eq(appInstallations.status, APP_INSTALLATION_STATUS.INSTALLED),
          inArray(appVersions.status, [APP_VERSION_STATUS.AVAILABLE, APP_VERSION_STATUS.DEPRECATED])
        )
      )
      .limit(1);

    if (!row) {
      throw new ForbiddenException("App is not installed for the current user");
    }

    this.assertValidBaseUrl(row.baseUrl);

    return row;
  }

  private assertValidBaseUrl(baseUrl: string): void {
    try {
      const parsed = new URL(baseUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Invalid gateway app baseUrl protocol");
      }
    } catch {
      throw new ServiceUnavailableException("Remote app is not available");
    }
  }

  private resolveMethod(method: string): AppGatewayMethod {
    const normalizedMethod = method.toUpperCase();
    if (Object.values(APP_GATEWAY_METHOD).includes(normalizedMethod as AppGatewayMethod)) {
      return normalizedMethod as AppGatewayMethod;
    }

    throw new ServiceUnavailableException("Gateway method is not supported");
  }

  private buildTargetUrl(baseUrl: string, appId: string, originalUrl: string): string {
    const routePrefix = `/apps/${encodeURIComponent(appId)}/api`;
    const fallbackPrefix = `/apps/${appId}/api`;
    const [pathPart = "", queryPart] = originalUrl.split("?", 2);
    const remotePath = pathPart.startsWith(routePrefix)
      ? pathPart.slice(routePrefix.length)
      : pathPart.startsWith(fallbackPrefix)
        ? pathPart.slice(fallbackPrefix.length)
        : "";
    const normalizedPath = remotePath.length > 0 ? remotePath : "/";
    const target = new URL(normalizedPath, this.normalizeBaseUrl(baseUrl));

    if (queryPart !== undefined && queryPart.length > 0) {
      target.search = queryPart;
    }

    return target.toString();
  }

  private normalizeBaseUrl(baseUrl: string): string {
    return baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  }

  private resolveRequestId(request: AppGatewayRequest): string {
    const incoming = request.headers[APP_GATEWAY_HEADER.REQUEST_ID];
    if (typeof incoming === "string" && incoming.length > 0 && incoming.length <= 128) {
      return incoming;
    }

    return randomUUID();
  }

  private buildForwardHeaders(
    request: AppGatewayRequest,
    context: AppGatewayInstallationContext,
    requestId: string,
    body: BodyInit | undefined
  ): Headers {
    const headers = new Headers();

    for (const [name, value] of Object.entries(request.headers)) {
      const normalizedName = name.toLowerCase();
      if (this.isSensitiveRequestHeader(normalizedName) || value === undefined) {
        continue;
      }

      if (Array.isArray(value)) {
        headers.set(name, value.join(", "));
      } else {
        headers.set(name, value);
      }
    }

    if (body !== undefined && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }

    headers.set(APP_GATEWAY_HEADER.USER_ID, context.userId);
    headers.set(APP_GATEWAY_HEADER.INSTALLATION_ID, context.installationId);
    headers.set(APP_GATEWAY_HEADER.APP_ID, context.appId);
    headers.set(APP_GATEWAY_HEADER.REQUEST_ID, requestId);
    headers.set(APP_GATEWAY_HEADER.APP_VERSION, context.appVersion);

    return headers;
  }

  private isSensitiveRequestHeader(headerName: string): boolean {
    return (
      SENSITIVE_REQUEST_HEADER_NAMES.has(headerName) ||
      headerName.startsWith("x-forwarded-") ||
      headerName.startsWith("x-meshflow-") ||
      headerName.includes("service-token") ||
      headerName.includes("secret") ||
      headerName.includes("credential")
    );
  }

  private async resolveBody(request: AppGatewayRequest, method: AppGatewayMethod): Promise<GatewayRequestBody> {
    if (!FORWARDED_BODY_METHODS.has(method)) {
      return { body: undefined };
    }

    if (typeof request.body === "string") {
      return { body: request.body };
    }

    if (Buffer.isBuffer(request.body)) {
      return { body: request.body.toString("utf8") };
    }

    if (request.body !== undefined && this.hasParsedBody(request.body)) {
      return { body: JSON.stringify(request.body) };
    }

    const rawBody = await this.readRawBody(request);
    return { body: rawBody.length > 0 ? rawBody.toString("utf8") : undefined };
  }

  private hasParsedBody(body: unknown): boolean {
    if (typeof body !== "object" || body === null) {
      return true;
    }

    return Object.keys(body).length > 0;
  }

  private async readRawBody(request: AppGatewayRequest): Promise<Buffer> {
    const chunks: Buffer[] = [];

    for await (const chunk of request) {
      if (Buffer.isBuffer(chunk)) {
        chunks.push(chunk);
      } else if (typeof chunk === "string") {
        chunks.push(Buffer.from(chunk));
      }
    }

    return Buffer.concat(chunks);
  }

  private async fetchRemote(
    targetUrl: string,
    init: { method: AppGatewayMethod; headers: Headers; body: BodyInit | undefined }
  ): Promise<AppGatewayForwardResult> {
    const abortController = new AbortController();
    const timeout = setTimeout(() => abortController.abort(), GATEWAY_TIMEOUT_MS);

    try {
      const requestInit: RequestInit = {
        method: init.method,
        headers: init.headers,
        signal: abortController.signal
      };

      if (init.body !== undefined) {
        requestInit.body = init.body;
      }

      const response = await fetch(targetUrl, requestInit);
      const contentType = response.headers.get("content-type") ?? "";
      const rawBody = Buffer.from(await response.arrayBuffer());

      if (response.status >= 500) {
        this.logger.warn({
          event: "gateway.remote.failed",
          message: "Remote app returned an error",
          requestId: init.headers.get(APP_GATEWAY_HEADER.REQUEST_ID) ?? undefined,
          statusCode: response.status,
          appId: init.headers.get(APP_GATEWAY_HEADER.APP_ID) ?? undefined,
          errorCode: ERROR_CODE.REMOTE_APP_UNAVAILABLE
        });
        return {
          status: response.status,
          headers: { "content-type": "application/json" },
          body: this.buildGatewayErrorBody(
            ERROR_CODE.REMOTE_APP_UNAVAILABLE,
            "Remote app returned an error",
            init.headers.get(APP_GATEWAY_HEADER.REQUEST_ID) ?? undefined
          )
        };
      }

      return {
        status: response.status,
        headers: this.sanitizeResponseHeaders(response.headers),
        body: this.sanitizeResponseBody(rawBody, contentType)
      };
    } catch {
      this.logger.warn({
        event: "gateway.remote.unavailable",
        message: "Remote app is unavailable",
        requestId: init.headers.get(APP_GATEWAY_HEADER.REQUEST_ID) ?? undefined,
        statusCode: 503,
        appId: init.headers.get(APP_GATEWAY_HEADER.APP_ID) ?? undefined,
        errorCode: ERROR_CODE.REMOTE_APP_UNAVAILABLE
      });
      return {
        status: 503,
        headers: { "content-type": "application/json" },
        body: this.buildGatewayErrorBody(
          ERROR_CODE.REMOTE_APP_UNAVAILABLE,
          "Remote app is unavailable",
          init.headers.get(APP_GATEWAY_HEADER.REQUEST_ID) ?? undefined
        )
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  private sanitizeResponseHeaders(headers: Headers): Record<string, string> {
    const safeHeaders: Record<string, string> = {};

    headers.forEach((value, name) => {
      const normalizedName = name.toLowerCase();
      if (this.isSensitiveResponseHeader(normalizedName)) {
        return;
      }

      safeHeaders[name] = value;
    });

    return safeHeaders;
  }

  private buildGatewayErrorBody(code: MeshFlowErrorResponse["error"]["code"], message: string, requestId: string | undefined): Buffer {
    const body: MeshFlowErrorResponse = {
      error: {
        code,
        message,
        ...(requestId === undefined ? {} : { requestId })
      }
    };

    return Buffer.from(JSON.stringify(body));
  }

  private isSensitiveResponseHeader(headerName: string): boolean {
    return (
      SENSITIVE_RESPONSE_HEADER_NAMES.has(headerName) ||
      headerName.includes("service-token") ||
      headerName.includes("secret") ||
      headerName.includes("credential") ||
      headerName.includes("authorization")
    );
  }

  private sanitizeResponseBody(body: Buffer, contentType: string): Buffer {
    if (!this.isTextualContentType(contentType)) {
      return body;
    }

    const sanitized = body.toString("utf8")
      .replace(TOKEN_LIKE_PATTERN, "[redacted]")
      .replace(SERVICE_TOKEN_FIELD_PATTERN, "$1[redacted]$2")
      .replace(SECRET_FIELD_PATTERN, "$1[redacted]$2");

    return Buffer.from(sanitized);
  }

  private isTextualContentType(contentType: string): boolean {
    return contentType.includes("application/json") || contentType.startsWith("text/");
  }
}
