import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { eq, sql } from "drizzle-orm";
import { DatabaseService } from "../src/database/database.service";
import {
  appDefinitions,
  appInstallations,
  appJobDefinitions,
  appJobRuns,
  appVersions,
  users
} from "../src/database/schema";
import { APP_JOB_RUN_STATUS } from "../src/database/schema/enums";
import { AppJobsRepository } from "../src/modules/app-jobs/app-jobs.repository";
import { AppJobsService } from "../src/modules/app-jobs/app-jobs.service";

const RUN_DATABASE_INTEGRATION_TESTS = process.env.RUN_DATABASE_INTEGRATION_TESTS === "true";
const describeDatabase = RUN_DATABASE_INTEGRATION_TESTS ? describe : describe.skip;

interface PreparedJobRunDependencies {
  userId: string;
  appInstallationId: string;
  appJobDefinitionId: string;
}

describeDatabase("App jobs run persistence (integration)", () => {
  let databaseService: DatabaseService | undefined;
  let service: AppJobsService;

  beforeEach(async () => {
    await resetDatabase();
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    service = new AppJobsService(new AppJobsRepository(databaseService));
  });

  afterEach(async () => {
    if (databaseService) {
      await databaseService.onModuleDestroy();
      databaseService = undefined;
    }
  });

  afterAll(async () => {
    await resetDatabase();
  });

  it("creates a pending run with a run key and schedule", async () => {
    const deps = await prepareJobRunDependencies(getDatabaseService(databaseService));
    const scheduledFor = new Date("2026-01-01T10:00:00.000Z");

    const run = await service.createRun({
      appJobDefinitionId: deps.appJobDefinitionId,
      appInstallationId: deps.appInstallationId,
      userId: deps.userId,
      runKey: "expenses:daily:2026-01-01",
      scheduledFor
    });

    expect(run).toMatchObject({
      appJobDefinitionId: deps.appJobDefinitionId,
      appInstallationId: deps.appInstallationId,
      userId: deps.userId,
      runKey: "expenses:daily:2026-01-01",
      status: APP_JOB_RUN_STATUS.PENDING,
      scheduledFor
    });
    expect(run.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("rejects duplicate run keys for the same job definition and installation", async () => {
    const deps = await prepareJobRunDependencies(getDatabaseService(databaseService));
    const input = {
      appJobDefinitionId: deps.appJobDefinitionId,
      appInstallationId: deps.appInstallationId,
      userId: deps.userId,
      runKey: "expenses:daily:duplicate"
    };

    await service.createRun(input);
    await expect(service.createRun(input)).rejects.toThrow("already exists");

    const runs = await getDatabaseService(databaseService).db
      .select()
      .from(appJobRuns)
      .where(eq(appJobRuns.runKey, input.runKey));
    expect(runs).toHaveLength(1);
  });

  it("marks a run as running and then succeeded with safe result metadata", async () => {
    const deps = await prepareJobRunDependencies(getDatabaseService(databaseService));
    const run = await service.createRun({
      appJobDefinitionId: deps.appJobDefinitionId,
      appInstallationId: deps.appInstallationId,
      userId: deps.userId,
      runKey: "expenses:daily:succeeded"
    });

    const running = await service.markRunning(run.id, "request-123");
    expect(running.status).toBe(APP_JOB_RUN_STATUS.RUNNING);
    expect(running.requestId).toBe("request-123");
    expect(running.startedAt).toBeInstanceOf(Date);

    const succeeded = await service.markSucceeded(run.id, {
      remoteStatus: 200,
      metadata: {
        durationMs: 123,
        processed: 4,
        responseBody: { leaked: true },
        headers: { authorization: "Bearer secret" }
      }
    });

    expect(succeeded.status).toBe(APP_JOB_RUN_STATUS.SUCCEEDED);
    expect(succeeded.remoteStatus).toBe(200);
    expect(succeeded.finishedAt).toBeInstanceOf(Date);
    expect(succeeded.resultJson).toMatchObject({ durationMs: 123, processed: 4 });
    expect(JSON.stringify(succeeded.resultJson)).not.toContain("leaked");
    expect(JSON.stringify(succeeded.resultJson)).not.toContain("secret");
  });

  it("marks a run as failed with sanitized error metadata", async () => {
    const deps = await prepareJobRunDependencies(getDatabaseService(databaseService));
    const run = await service.createRun({
      appJobDefinitionId: deps.appJobDefinitionId,
      appInstallationId: deps.appInstallationId,
      userId: deps.userId,
      runKey: "expenses:daily:failed"
    });

    const failed = await service.markFailed(run.id, {
      remoteStatus: 503,
      error: {
        message: "Remote app unavailable",
        code: "REMOTE_UNAVAILABLE",
        stack: "secret stack trace",
        request: { token: "mfst_secret" },
        details: { retryable: true, password: "secret" }
      }
    });

    expect(failed.status).toBe(APP_JOB_RUN_STATUS.FAILED);
    expect(failed.remoteStatus).toBe(503);
    expect(failed.finishedAt).toBeInstanceOf(Date);
    expect(failed.errorJson).toMatchObject({
      message: "Remote app unavailable",
      code: "REMOTE_UNAVAILABLE",
      details: { retryable: true }
    });
    expect(JSON.stringify(failed.errorJson)).not.toContain("stack trace");
    expect(JSON.stringify(failed.errorJson)).not.toContain("mfst_secret");
    expect(JSON.stringify(failed.errorJson)).not.toContain("password");
  });
});

async function prepareJobRunDependencies(
  databaseService: DatabaseService
): Promise<PreparedJobRunDependencies> {
  const appId = `expenses-${randomUUID()}`;
  const [user] = await databaseService.db
    .insert(users)
    .values({ email: `${appId}@meshflow.local`, passwordHash: "hash" })
    .returning();

  if (!user) {
    throw new Error("Failed to create job run test user");
  }

  const [appDefinition] = await databaseService.db
    .insert(appDefinitions)
    .values({ appId, name: "Expenses", publisher: "MeshFlow" })
    .returning();

  if (!appDefinition) {
    throw new Error("Failed to create job run test app definition");
  }

  const [appVersion] = await databaseService.db
    .insert(appVersions)
    .values({
      appDefinitionId: appDefinition.id,
      version: "1.0.0",
      coreCompatibility: ">=0.1.0",
      manifestUrl: "https://apps.meshflow.local/manifest.json",
      packageUrl: "https://apps.meshflow.local/package.tgz",
      baseUrl: "https://apps.meshflow.local",
      healthPath: "/health",
      openapiPath: "/openapi.json",
      manifestJson: { appId, version: "1.0.0" }
    })
    .returning();

  if (!appVersion) {
    throw new Error("Failed to create job run test app version");
  }

  const [appInstallation] = await databaseService.db
    .insert(appInstallations)
    .values({
      appDefinitionId: appDefinition.id,
      appVersionId: appVersion.id,
      userId: user.id
    })
    .returning();

  const [appJobDefinition] = await databaseService.db
    .insert(appJobDefinitions)
    .values({
      appVersionId: appVersion.id,
      jobId: "daily-summary",
      name: "Daily summary",
      path: "/jobs/daily-summary",
      method: "POST",
      scheduleJson: { kind: "cron", expression: "0 10 * * *" },
      enabled: true,
      timeoutMs: 30000
    })
    .returning();

  if (!appInstallation || !appJobDefinition) {
    throw new Error("Failed to create job run test installation or job definition");
  }

  return {
    userId: user.id,
    appInstallationId: appInstallation.id,
    appJobDefinitionId: appJobDefinition.id
  };
}

function createDatabaseService(): DatabaseService {
  return new DatabaseService(new ConfigService({ DATABASE_URL: process.env.DATABASE_URL }));
}

function getDatabaseService(databaseService: DatabaseService | undefined): DatabaseService {
  if (!databaseService) {
    throw new Error("Database service was not initialized");
  }

  return databaseService;
}

async function resetDatabase(): Promise<void> {
  const databaseService = createDatabaseService();
  await databaseService.onModuleInit();
  await databaseService.db.execute(sql.raw(`
    truncate table
      app_job_runs,
      app_job_definitions,
      app_installations,
      app_versions,
      app_definitions,
      users
    cascade
  `));
  await databaseService.onModuleDestroy();
}
