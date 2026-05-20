import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ACTOR_TYPE, APP_JOB_RUN_STATUS } from "../../database/schema/enums";
import { APP_GATEWAY_HEADER, APP_GATEWAY_METHOD } from "../app-gateway/app-gateway.types";
import { buildAppJobRunAuditMetadata } from "../audit/audit-log-builders";
import { AuditService } from "../audit/audit.service";
import { AUDIT_ACTION, AUDIT_TARGET_TYPE } from "../audit/audit.types";
import { sanitizeJobRunErrorMetadata, sanitizeJobRunResultMetadata } from "./app-job-run-sanitizer";
import { AppJobsRepository } from "./app-jobs.repository";
import type {
  AppJobDueExecutionContext,
  AppJobExecutionContext,
  AppJobRun,
  CompleteAppJobRunInput,
  CreateAppJobRunInput,
  FailAppJobRunInput,
  ManualAppJobRunInput,
  RunDueJobsResult
} from "./app-jobs.types";

const DEFAULT_JOB_TIMEOUT_MS = 30_000;
const MIN_JOB_TIMEOUT_MS = 100;
const MAX_JOB_TIMEOUT_MS = 120_000;

const APP_JOB_SCHEDULE_TYPE = {
  DAILY: "daily"
} as const;

const APP_JOB_SCHEDULE_TIMEZONE = {
  UTC: "UTC"
} as const;

interface AppJobDailySchedule {
  type: (typeof APP_JOB_SCHEDULE_TYPE)[keyof typeof APP_JOB_SCHEDULE_TYPE];
  time: string;
  timezone: string;
}

interface DueJobWindow {
  runKey: string;
  scheduledFor: Date;
}

interface RemoteJobCallResult {
  remoteStatus: number;
  durationMs: number;
}

interface RemoteJobRunMetadata {
  requestId: string;
  durationMs: number;
}

interface RemoteJobRunErrorMetadata extends RemoteJobRunMetadata {
  message: string;
  code: string;
  status?: number;
}

@Injectable()
export class AppJobsService {
  constructor(
    private readonly repository: AppJobsRepository,
    private readonly auditService?: AuditService
  ) {}

  async executeManualRun(input: ManualAppJobRunInput): Promise<AppJobRun> {
    const context = await this.repository.resolveExecutionContext(input.jobDefinitionId, input.installationId);
    this.assertExecutableContext(context);

    const requestId = randomUUID();
    const runKey = input.runKey ?? this.createManualRunKey(context, requestId);
    return this.executeResolvedContext({
      context,
      runKey,
      requestId,
      auditActorId: input.requestedByUserId
    });
  }

  async runDueJobs(now: Date): Promise<RunDueJobsResult> {
    const candidates = await this.repository.findEnabledDailyJobContextsForActiveInstallations();
    const result: RunDueJobsResult = {
      considered: candidates.length,
      executed: 0,
      skipped: 0,
      failed: 0
    };

    for (const context of candidates) {
      const window = this.resolveDueJobWindow(context, now);
      if (!window) {
        result.skipped += 1;
        continue;
      }

      try {
        const run = await this.executeResolvedContext({
          context,
          runKey: window.runKey,
          requestId: randomUUID(),
          scheduledFor: window.scheduledFor
        });
        result.executed += 1;
        if (run.status === APP_JOB_RUN_STATUS.FAILED) {
          result.failed += 1;
        }
      } catch (error) {
        result.skipped += 1;
        if (!(error instanceof ConflictException)) {
          result.failed += 1;
        }
      }
    }

    return result;
  }

  private async executeResolvedContext(input: {
    context: AppJobExecutionContext;
    runKey: string;
    requestId: string;
    scheduledFor?: Date | null;
    auditActorId?: string;
  }): Promise<AppJobRun> {
    this.assertExecutableContext(input.context);

    const run = await this.createRun({
      appJobDefinitionId: input.context.appJobDefinitionId,
      appInstallationId: input.context.appInstallationId,
      userId: input.context.userId,
      runKey: input.runKey,
      requestId: input.requestId,
      scheduledFor: input.scheduledFor ?? null
    });

    await this.markRunning(run.id, input.requestId);

    try {
      const remoteResult = await this.callRemoteJob(input.context, input.requestId);
      if (remoteResult.remoteStatus < 200 || remoteResult.remoteStatus >= 300) {
        const failed = await this.markFailed(run.id, {
          remoteStatus: remoteResult.remoteStatus,
          error: this.createRemoteErrorMetadata(input.requestId, remoteResult, "Remote app returned an error")
        });
        await this.recordManualRunAuditIfNeeded(input.auditActorId, input.context, failed, input.requestId);
        return failed;
      }

      const succeeded = await this.markSucceeded(run.id, {
        remoteStatus: remoteResult.remoteStatus,
        metadata: this.createRemoteResultMetadata(input.requestId, remoteResult.durationMs)
      });
      await this.recordManualRunAuditIfNeeded(input.auditActorId, input.context, succeeded, input.requestId);
      return succeeded;
    } catch (error) {
      const failed = await this.markFailed(run.id, {
        error: this.createCaughtErrorMetadata(input.requestId, error)
      });
      await this.recordManualRunAuditIfNeeded(input.auditActorId, input.context, failed, input.requestId);
      return failed;
    }
  }

  async createRun(input: CreateAppJobRunInput): Promise<AppJobRun> {
    return this.repository.createPendingRun(input);
  }

  async markRunning(runId: string, requestId?: string | null): Promise<AppJobRun> {
    return this.repository.updateRun(runId, {
      status: APP_JOB_RUN_STATUS.RUNNING,
      requestId: requestId ?? null,
      startedAt: new Date(),
      updatedAt: new Date()
    });
  }

  async markSucceeded(runId: string, input: CompleteAppJobRunInput = {}): Promise<AppJobRun> {
    return this.repository.updateRun(runId, {
      status: APP_JOB_RUN_STATUS.SUCCEEDED,
      finishedAt: new Date(),
      remoteStatus: input.remoteStatus ?? null,
      resultJson: sanitizeJobRunResultMetadata(input.metadata ?? null),
      errorJson: null,
      updatedAt: new Date()
    });
  }

  async markFailed(runId: string, input: FailAppJobRunInput): Promise<AppJobRun> {
    return this.repository.updateRun(runId, {
      status: APP_JOB_RUN_STATUS.FAILED,
      finishedAt: new Date(),
      remoteStatus: input.remoteStatus ?? null,
      resultJson: null,
      errorJson: sanitizeJobRunErrorMetadata(input.error),
      updatedAt: new Date()
    });
  }

  async markSkipped(runId: string, metadata?: unknown): Promise<AppJobRun> {
    return this.repository.updateRun(runId, {
      status: APP_JOB_RUN_STATUS.SKIPPED,
      finishedAt: new Date(),
      resultJson: sanitizeJobRunResultMetadata(metadata ?? null),
      errorJson: null,
      updatedAt: new Date()
    });
  }

  private assertExecutableContext(context: AppJobExecutionContext): void {
    if (!context.enabled) {
      throw new BadRequestException("App job is disabled");
    }

    if (context.jobMethod.toUpperCase() !== APP_GATEWAY_METHOD.POST) {
      throw new BadRequestException("App job method is not supported");
    }

    try {
      const parsed = new URL(context.baseUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Unsupported protocol");
      }
    } catch {
      throw new ServiceUnavailableException("Remote app is not available");
    }
  }

  private createManualRunKey(context: AppJobExecutionContext, requestId: string): string {
    return `manual:${context.jobId}:${context.appInstallationId}:${requestId}`;
  }

  private resolveDueJobWindow(context: AppJobDueExecutionContext, now: Date): DueJobWindow | null {
    const schedule = this.parseDailySchedule(context.scheduleJson);
    if (!schedule) {
      return null;
    }

    if (schedule.timezone !== APP_JOB_SCHEDULE_TIMEZONE.UTC) {
      // TODO: B17 supports UTC execution only. Future scheduler work should resolve IANA timezones safely.
      return null;
    }

    const [hourText, minuteText] = schedule.time.split(":");
    const hour = Number(hourText);
    const minute = Number(minuteText);
    const nowHour = now.getUTCHours();
    const nowMinute = now.getUTCMinutes();
    const isDue = hour < nowHour || (hour === nowHour && minute <= nowMinute);
    if (!isDue) {
      return null;
    }

    const windowDate = this.formatUtcDateKey(now);
    return {
      runKey: `daily:${context.jobId}:${context.appInstallationId}:${windowDate}`,
      scheduledFor: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute, 0, 0))
    };
  }

  private parseDailySchedule(scheduleJson: unknown): AppJobDailySchedule | null {
    if (typeof scheduleJson !== "object" || scheduleJson === null) {
      return null;
    }

    const candidate = scheduleJson as Record<string, unknown>;
    if (candidate.type !== APP_JOB_SCHEDULE_TYPE.DAILY) {
      return null;
    }

    if (typeof candidate.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(candidate.time)) {
      return null;
    }

    if (typeof candidate.timezone !== "string") {
      return null;
    }

    return {
      type: APP_JOB_SCHEDULE_TYPE.DAILY,
      time: candidate.time,
      timezone: candidate.timezone
    };
  }

  private formatUtcDateKey(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  private async callRemoteJob(context: AppJobExecutionContext, requestId: string): Promise<RemoteJobCallResult> {
    const targetUrl = new URL(context.jobPath, this.normalizeBaseUrl(context.baseUrl));
    const headers = this.buildRemoteJobHeaders(context, requestId);
    const abortController = new AbortController();
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      abortController.abort();
    }, this.resolveTimeoutMs(context.timeoutMs));
    const startedAt = Date.now();

    try {
      const response = await fetch(targetUrl, {
        method: APP_GATEWAY_METHOD.POST,
        headers,
        signal: abortController.signal
      });

      return {
        remoteStatus: response.status,
        durationMs: Date.now() - startedAt
      };
    } catch (error) {
      if (timedOut) {
        const timeoutError = new Error("Remote app job timed out");
        timeoutError.name = "TimeoutError";
        throw timeoutError;
      }

      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  private buildRemoteJobHeaders(context: AppJobExecutionContext, requestId: string): Headers {
    const headers = new Headers();
    headers.set(APP_GATEWAY_HEADER.USER_ID, context.userId);
    headers.set(APP_GATEWAY_HEADER.INSTALLATION_ID, context.appInstallationId);
    headers.set(APP_GATEWAY_HEADER.APP_ID, context.appId);
    headers.set(APP_GATEWAY_HEADER.REQUEST_ID, requestId);
    headers.set(APP_GATEWAY_HEADER.APP_VERSION, context.appVersion);
    headers.set(APP_GATEWAY_HEADER.JOB_ID, context.jobId);
    return headers;
  }

  private normalizeBaseUrl(baseUrl: string): string {
    return baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  }

  private resolveTimeoutMs(timeoutMs: number | null): number {
    if (timeoutMs === null) {
      return DEFAULT_JOB_TIMEOUT_MS;
    }

    return Math.min(Math.max(timeoutMs, MIN_JOB_TIMEOUT_MS), MAX_JOB_TIMEOUT_MS);
  }

  private createRemoteResultMetadata(requestId: string, durationMs: number): RemoteJobRunMetadata {
    return { requestId, durationMs };
  }

  private createRemoteErrorMetadata(
    requestId: string,
    result: RemoteJobCallResult,
    message: string
  ): RemoteJobRunErrorMetadata {
    return {
      requestId,
      durationMs: result.durationMs,
      message,
      code: "REMOTE_APP_JOB_FAILED",
      status: result.remoteStatus
    };
  }

  private createCaughtErrorMetadata(requestId: string, error: unknown): RemoteJobRunErrorMetadata {
    const message = this.isAbortLikeError(error) ? "Remote app job timed out" : "Remote app is unavailable";
    return {
      requestId,
      durationMs: 0,
      message,
      code: "REMOTE_APP_JOB_UNAVAILABLE"
    };
  }

  private isAbortLikeError(error: unknown): boolean {
    if (!(error instanceof Error)) {
      return false;
    }

    return error.name === "AbortError" || error.name === "TimeoutError" || error.message.toLowerCase().includes("abort");
  }

  private async recordManualRunAudit(
    actorId: string,
    context: AppJobExecutionContext,
    run: AppJobRun,
    requestId: string
  ): Promise<void> {
    if (!this.auditService) {
      return;
    }

    await this.auditService.record({
      actorType: ACTOR_TYPE.USER,
      actorId,
      action: AUDIT_ACTION.APP_JOB_RUN,
      targetType: AUDIT_TARGET_TYPE.APP_INSTALLATION,
      targetId: context.appInstallationId,
      metadata: buildAppJobRunAuditMetadata({
        appId: context.appId,
        appVersion: context.appVersion,
        jobId: context.jobId,
        runId: run.id,
        runKey: run.runKey,
        remoteStatus: run.remoteStatus,
        requestId
      })
    });
  }

  private async recordManualRunAuditIfNeeded(
    actorId: string | undefined,
    context: AppJobExecutionContext,
    run: AppJobRun,
    requestId: string
  ): Promise<void> {
    if (!actorId) {
      return;
    }

    await this.recordManualRunAudit(actorId, context, run, requestId);
  }
}
