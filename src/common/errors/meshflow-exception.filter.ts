import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  type ExceptionFilter
} from "@nestjs/common";
import type { Response } from "express";
import { REQUEST_ID_HEADER, type MeshFlowRequest } from "../http/request-context";
import { StructuredLogger } from "../logging/structured-logger";
import { ERROR_CODE, type ErrorCode, type MeshFlowErrorResponse } from "./error-codes";

@Catch()
export class MeshFlowExceptionFilter implements ExceptionFilter {
  private readonly logger = new StructuredLogger(MeshFlowExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<MeshFlowRequest>();
    const response = http.getResponse<Response>();
    const statusCode = exception instanceof HttpException ? exception.getStatus() : 500;
    const code = this.resolveCode(exception, statusCode);
    const message = this.resolveMessage(exception, code);
    const details = this.resolveDetails(exception, code);
    const requestId = request.requestId ?? request.header(REQUEST_ID_HEADER);
    const body: MeshFlowErrorResponse = {
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details: this.logger.sanitize(details) }),
        ...(requestId === undefined ? {} : { requestId })
      }
    };

    this.logger.error({
      event: "http.request.failed",
      message,
      requestId,
      method: request.method,
      path: request.originalUrl,
      statusCode,
      userId: request.user?.id,
      appId: request.serviceApp?.appId,
      errorCode: code
    });

    response.status(statusCode).json(body);
  }

  private resolveCode(exception: unknown, statusCode: number): ErrorCode {
    if (exception instanceof BadRequestException) {
      return ERROR_CODE.VALIDATION_FAILED;
    }
    if (exception instanceof UnauthorizedException) {
      return ERROR_CODE.UNAUTHENTICATED;
    }
    if (exception instanceof ForbiddenException) {
      return ERROR_CODE.FORBIDDEN;
    }
    if (exception instanceof NotFoundException) {
      return ERROR_CODE.NOT_FOUND;
    }
    if (exception instanceof ConflictException) {
      return ERROR_CODE.CONFLICT;
    }
    if (exception instanceof ServiceUnavailableException) {
      return ERROR_CODE.REMOTE_APP_UNAVAILABLE;
    }
    if (statusCode === 404) {
      return ERROR_CODE.NOT_FOUND;
    }
    return ERROR_CODE.INTERNAL_ERROR;
  }

  private resolveMessage(exception: unknown, code: ErrorCode): string {
    if (code === ERROR_CODE.INTERNAL_ERROR) {
      return "Internal server error";
    }
    if (exception instanceof HttpException) {
      const response = exception.getResponse();
      if (typeof response === "string") {
        return response;
      }
      if (isRecord(response) && typeof response.message === "string") {
        return response.message;
      }
      if (isRecord(response) && Array.isArray(response.message)) {
        return response.message.join("; ");
      }
    }
    if (exception instanceof Error && exception.message.length > 0) {
      return exception.message;
    }
    return "Request failed";
  }

  private resolveDetails(exception: unknown, code: ErrorCode): unknown {
    if (code === ERROR_CODE.INTERNAL_ERROR || !(exception instanceof HttpException)) {
      return undefined;
    }
    const response = exception.getResponse();
    if (isRecord(response) && "details" in response) {
      return response.details;
    }
    if (isRecord(response) && Array.isArray(response.message)) {
      return response.message;
    }
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
