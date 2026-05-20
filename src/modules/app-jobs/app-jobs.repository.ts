import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { DatabaseService } from "../../database/database.service";
import { appJobRuns } from "../../database/schema";
import { APP_JOB_RUN_STATUS } from "../../database/schema/enums";
import type { AppJobRun, AppJobRunTransitionPatch, CreateAppJobRunInput } from "./app-jobs.types";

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
