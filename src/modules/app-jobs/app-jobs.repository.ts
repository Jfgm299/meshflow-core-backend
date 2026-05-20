import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, eq } from "drizzle-orm";
import { DatabaseService } from "../../database/database.service";
import { appDefinitions, appInstallations, appJobDefinitions, appJobRuns, appVersions } from "../../database/schema";
import { APP_INSTALLATION_STATUS, APP_JOB_RUN_STATUS, APP_VERSION_STATUS } from "../../database/schema/enums";
import type {
  AppJobExecutionContext,
  AppJobDueExecutionContext,
  AppJobRun,
  AppJobRunTransitionPatch,
  CreateAppJobRunInput
} from "./app-jobs.types";

@Injectable()
export class AppJobsRepository {
  constructor(private readonly databaseService: DatabaseService) {}

  async createPendingRun(input: CreateAppJobRunInput): Promise<AppJobRun> {
    const [created] = await this.databaseService.db
      .insert(appJobRuns)
      .values({
        appJobDefinitionId: input.appJobDefinitionId,
        appInstallationId: input.appInstallationId,
        userId: input.userId,
        runKey: input.runKey,
        scheduledFor: input.scheduledFor ?? null,
        requestId: input.requestId ?? null,
        status: APP_JOB_RUN_STATUS.PENDING
      })
      .onConflictDoNothing({
        target: [appJobRuns.appJobDefinitionId, appJobRuns.appInstallationId, appJobRuns.runKey]
      })
      .returning();

    if (!created) {
      throw new ConflictException("App job run already exists for this definition, installation, and run key");
    }

    return created;
  }

  async resolveExecutionContext(jobDefinitionId: string, installationId: string): Promise<AppJobExecutionContext> {
    const [row] = await this.databaseService.db
      .select({
        appJobDefinitionId: appJobDefinitions.id,
        appInstallationId: appInstallations.id,
        userId: appInstallations.userId,
        appDefinitionId: appDefinitions.id,
        appVersionId: appVersions.id,
        appId: appDefinitions.appId,
        appVersion: appVersions.version,
        baseUrl: appVersions.baseUrl,
        jobId: appJobDefinitions.jobId,
        jobPath: appJobDefinitions.path,
        jobMethod: appJobDefinitions.method,
        timeoutMs: appJobDefinitions.timeoutMs,
        enabled: appJobDefinitions.enabled
      })
      .from(appJobDefinitions)
      .innerJoin(appVersions, eq(appJobDefinitions.appVersionId, appVersions.id))
      .innerJoin(appDefinitions, eq(appVersions.appDefinitionId, appDefinitions.id))
      .innerJoin(
        appInstallations,
        and(
          eq(appInstallations.id, installationId),
          eq(appInstallations.appDefinitionId, appDefinitions.id),
          eq(appInstallations.appVersionId, appVersions.id)
        )
      )
      .where(
        and(
          eq(appJobDefinitions.id, jobDefinitionId),
          eq(appInstallations.status, APP_INSTALLATION_STATUS.INSTALLED),
          eq(appVersions.status, APP_VERSION_STATUS.AVAILABLE)
        )
      )
      .limit(1);

    if (!row) {
      throw new ForbiddenException("Job is not available for the active installation");
    }

    return row;
  }

  async findEnabledDailyJobContextsForActiveInstallations(): Promise<AppJobDueExecutionContext[]> {
    return this.databaseService.db
      .select({
        appJobDefinitionId: appJobDefinitions.id,
        appInstallationId: appInstallations.id,
        userId: appInstallations.userId,
        appDefinitionId: appDefinitions.id,
        appVersionId: appVersions.id,
        appId: appDefinitions.appId,
        appVersion: appVersions.version,
        baseUrl: appVersions.baseUrl,
        jobId: appJobDefinitions.jobId,
        jobPath: appJobDefinitions.path,
        jobMethod: appJobDefinitions.method,
        timeoutMs: appJobDefinitions.timeoutMs,
        enabled: appJobDefinitions.enabled,
        scheduleJson: appJobDefinitions.scheduleJson
      })
      .from(appJobDefinitions)
      .innerJoin(appVersions, eq(appJobDefinitions.appVersionId, appVersions.id))
      .innerJoin(appDefinitions, eq(appVersions.appDefinitionId, appDefinitions.id))
      .innerJoin(
        appInstallations,
        and(
          eq(appInstallations.appDefinitionId, appDefinitions.id),
          eq(appInstallations.appVersionId, appVersions.id)
        )
      )
      .where(
        and(
          eq(appJobDefinitions.enabled, true),
          eq(appInstallations.status, APP_INSTALLATION_STATUS.INSTALLED),
          eq(appVersions.status, APP_VERSION_STATUS.AVAILABLE)
        )
      )
      .orderBy(asc(appJobDefinitions.id), asc(appInstallations.id));
  }

  async updateRun(runId: string, patch: AppJobRunTransitionPatch): Promise<AppJobRun> {
    const [updated] = await this.databaseService.db
      .update(appJobRuns)
      .set(patch)
      .where(eq(appJobRuns.id, runId))
      .returning();

    if (!updated) {
      throw new NotFoundException("App job run not found");
    }

    return updated;
  }
}
