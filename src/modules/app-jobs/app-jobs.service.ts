import { Injectable } from "@nestjs/common";
import { APP_JOB_RUN_STATUS } from "../../database/schema/enums";
import { sanitizeJobRunErrorMetadata, sanitizeJobRunResultMetadata } from "./app-job-run-sanitizer";
import { AppJobsRepository } from "./app-jobs.repository";
import type { AppJobRun, CompleteAppJobRunInput, CreateAppJobRunInput, FailAppJobRunInput } from "./app-jobs.types";

@Injectable()
export class AppJobsService {
  constructor(private readonly repository: AppJobsRepository) {}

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
}
