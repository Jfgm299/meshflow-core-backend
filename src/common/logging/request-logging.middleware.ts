import { randomUUID } from "node:crypto";
import type { NextFunction, Response } from "express";
import { REQUEST_ID_HEADER, type MeshFlowRequest } from "../http/request-context";
import { StructuredLogger } from "./structured-logger";

const logger = new StructuredLogger("HttpRequest");

export function requestLoggingMiddleware(request: MeshFlowRequest, response: Response, next: NextFunction): void {
  const startedAt = process.hrtime.bigint();
  const incomingRequestId = request.header(REQUEST_ID_HEADER);
  request.requestId = incomingRequestId && incomingRequestId.length <= 128 ? incomingRequestId : randomUUID();
  response.setHeader(REQUEST_ID_HEADER, request.requestId);

  response.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    logger.info({
      event: "http.request.completed",
      message: `${request.method} ${request.originalUrl} completed`,
      requestId: request.requestId,
      method: request.method,
      path: request.originalUrl,
      statusCode: response.statusCode,
      durationMs: Math.round(durationMs),
      userId: request.user?.id,
      appId: request.serviceApp?.appId
    });
  });

  next();
}
