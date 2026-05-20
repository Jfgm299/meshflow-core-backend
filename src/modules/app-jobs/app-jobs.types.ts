import type { InferSelectModel } from "drizzle-orm";
import type { appJobRuns } from "../../database/schema";
import type { APP_JOB_RUN_STATUS, AppJobRunStatus } from "../../database/schema/enums";

export type AppJobRun = InferSelectModel<typeof appJobRuns>;

export interface CreateAppJobRunInput {
  appJobDefinitionId: string;
  appInstallationId: string;
  userId: string;
  runKey: string;
  scheduledFor?: Date | null;
  requestId?: string | null;
}

export interface CompleteAppJobRunInput {
  remoteStatus?: number | null;
  metadata?: unknown;
}

export interface FailAppJobRunInput {
  remoteStatus?: number | null;
  error: unknown;
}

export interface AppJobRunTransitionPatch {
  status: AppJobRunStatus;
  requestId?: string | null;
  startedAt?: Date | null;
  finishedAt?: Date | null;
  remoteStatus?: number | null;
  resultJson?: unknown;
  errorJson?: unknown;
  updatedAt: Date;
}

export type AppJobTerminalStatus =
  typeof APP_JOB_RUN_STATUS.SUCCEEDED | typeof APP_JOB_RUN_STATUS.FAILED | typeof APP_JOB_RUN_STATUS.SKIPPED;

export interface AppJobExecutionContext {
  appJobDefinitionId: string;
  appInstallationId: string;
  userId: string;
  appDefinitionId: string;
  appVersionId: string;
  appId: string;
  appVersion: string;
  baseUrl: string;
  jobId: string;
  jobPath: string;
  jobMethod: string;
  timeoutMs: number | null;
  enabled: boolean;
}

export interface AppJobDueExecutionContext extends AppJobExecutionContext {
  scheduleJson: unknown;
}

export interface RunDueJobsResult {
  considered: number;
  executed: number;
  skipped: number;
  failed: number;
}

export interface ManualAppJobRunInput {
  jobDefinitionId: string;
  installationId: string;
  runKey?: string;
  requestedByUserId: string;
}
