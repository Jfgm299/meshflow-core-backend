import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { eq, sql } from "drizzle-orm";
import * as request from "supertest";
import { DatabaseService } from "../src/database/database.service";
import {
  appDefinitions,
  appInstallations,
  appJobDefinitions,
  appJobRuns,
  appVersions,
  users
} from "../src/database/schema";
import { APP_INSTALLATION_STATUS, APP_JOB_RUN_STATUS } from "../src/database/schema/enums";
import { AppJobsRepository } from "../src/modules/app-jobs/app-jobs.repository";
import { AppJobsService } from "../src/modules/app-jobs/app-jobs.service";
import { createTestApp as createConfiguredTestApp } from "./create-test-app";

const RUN_DATABASE_INTEGRATION_TESTS = process.env.RUN_DATABASE_INTEGRATION_TESTS === "true";
const describeDatabase = RUN_DATABASE_INTEGRATION_TESTS ? describe : describe.skip;

interface PreparedJobRunDependencies {
  appId: string;
  userId: string;
  appInstallationId: string;
  appJobDefinitionId: string;
}

interface AuthResponseBody {
  accessToken: string;
  user: UserResponseBody;
}

interface UserResponseBody {
  id: string;
  email: string;
  roles: string[];
}

interface RemoteJobRequestRecord {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

interface PreparedJobRunOptions {
  path?: string;
  timeoutMs?: number;
  installationStatus?: string;
  jobId?: string;
  enabled?: boolean;
  scheduleJson?: unknown;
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

describeDatabase("App jobs manual execution endpoint (integration)", () => {
  let app: INestApplication | undefined;
  let databaseService: DatabaseService | undefined;
  let remoteServer: Server | undefined;
  let remoteRequests: RemoteJobRequestRecord[] = [];

  beforeAll(async () => {
    remoteServer = createServer((req, res) => {
      void handleRemoteJobRequest(req, res, remoteRequests);
    });
    await new Promise<void>((resolveServer) => remoteServer?.listen(4011, resolveServer));
  });

  beforeEach(async () => {
    remoteRequests = [];
    await resetDatabase();
    app = await createConfiguredTestApp();
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
  });

  afterEach(async () => {
    if (databaseService) {
      await databaseService.onModuleDestroy();
      databaseService = undefined;
    }
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  afterAll(async () => {
    await new Promise<void>((resolveServer, reject) => {
      if (!remoteServer) {
        resolveServer();
        return;
      }
      remoteServer.close((error) => (error ? reject(error) : resolveServer()));
    });
    await resetDatabase();
  });

  it("rejects non-admin users", async () => {
    const currentApp = getApp(app);
    const deps = await prepareJobRunDependencies(getDatabaseService(databaseService));
    const user = await registerUser(currentApp, `job-user-${randomUUID()}@meshflow.local`);

    await request(currentApp.getHttpServer())
      .post(`/app-jobs/${deps.appJobDefinitionId}/run`)
      .set("Authorization", `Bearer ${user.accessToken}`)
      .send({ installationId: deps.appInstallationId, runKey: "manual:non-admin" })
      .expect(403);

    expect(remoteRequests).toHaveLength(0);
  });

  it("lets admins trigger an active installation job with trusted MeshFlow headers only", async () => {
    const currentApp = getApp(app);
    const deps = await prepareJobRunDependencies(getDatabaseService(databaseService));
    const admin = await loginAsAdmin(currentApp);

    await request(currentApp.getHttpServer())
      .post(`/app-jobs/${deps.appJobDefinitionId}/run`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .set("Cookie", "meshflow_refresh=secret-cookie")
      .set("X-Service-Token", "mfst_clientsecret")
      .send({ installationId: deps.appInstallationId, runKey: "manual:success" })
      .expect(201)
      .expect((response) => {
        expect(response.body).toMatchObject({
          status: APP_JOB_RUN_STATUS.SUCCEEDED,
          remoteStatus: 204,
          runKey: "manual:success"
        });
      });

    expect(remoteRequests).toHaveLength(1);
    const remoteRequest = remoteRequests[0];
    expect(remoteRequest).toBeDefined();
    expect(remoteRequest?.method).toBe("POST");
    expect(remoteRequest?.url).toBe("/jobs/daily-summary");
    expect(remoteRequest?.headers["x-meshflow-user-id"]).toBe(deps.userId);
    expect(remoteRequest?.headers["x-meshflow-installation-id"]).toBe(deps.appInstallationId);
    expect(remoteRequest?.headers["x-meshflow-app-id"]).toBe(deps.appId);
    expect(remoteRequest?.headers["x-meshflow-request-id"]).toBeDefined();
    expect(remoteRequest?.headers["x-meshflow-app-version"]).toBe("1.0.0");
    expect(remoteRequest?.headers["x-meshflow-job-id"]).toBe("daily-summary");
    expect(remoteRequest?.headers.authorization).toBeUndefined();
    expect(remoteRequest?.headers.cookie).toBeUndefined();
    expect(remoteRequest?.headers["x-service-token"]).toBeUndefined();
  });

  it("stores safe success metadata without response bodies or headers", async () => {
    const currentApp = getApp(app);
    const deps = await prepareJobRunDependencies(getDatabaseService(databaseService));
    const admin = await loginAsAdmin(currentApp);

    await request(currentApp.getHttpServer())
      .post(`/app-jobs/${deps.appJobDefinitionId}/run`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ installationId: deps.appInstallationId, runKey: "manual:metadata" })
      .expect(201);

    const [run] = await getDatabaseService(databaseService).db
      .select()
      .from(appJobRuns)
      .where(eq(appJobRuns.runKey, "manual:metadata"));

    expect(run).toMatchObject({ status: APP_JOB_RUN_STATUS.SUCCEEDED, remoteStatus: 204 });
    expect(run?.startedAt).toBeInstanceOf(Date);
    expect(run?.finishedAt).toBeInstanceOf(Date);
    expect(run?.requestId).toEqual(expect.any(String));
    expect(run?.resultJson).toMatchObject({ durationMs: expect.any(Number) });
    const serializedRun = JSON.stringify(run);
    expect(serializedRun).not.toContain("set-cookie");
    expect(serializedRun).not.toContain("responseBody");
    expect(serializedRun).not.toContain("remote-secret");
  });

  it("marks remote 5xx responses as failed with sanitized error metadata", async () => {
    const currentApp = getApp(app);
    const deps = await prepareJobRunDependencies(getDatabaseService(databaseService), { path: "/jobs/remote-error" });
    const admin = await loginAsAdmin(currentApp);

    await request(currentApp.getHttpServer())
      .post(`/app-jobs/${deps.appJobDefinitionId}/run`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ installationId: deps.appInstallationId, runKey: "manual:remote-error" })
      .expect(201)
      .expect((response) => {
        expect(response.body).toMatchObject({ status: APP_JOB_RUN_STATUS.FAILED, remoteStatus: 500 });
      });

    const [run] = await getDatabaseService(databaseService).db
      .select()
      .from(appJobRuns)
      .where(eq(appJobRuns.runKey, "manual:remote-error"));
    expect(run?.errorJson).toMatchObject({ message: "Remote app returned an error", code: "REMOTE_APP_JOB_FAILED" });
    expect(JSON.stringify(run?.errorJson)).not.toContain("mfst_");
    expect(JSON.stringify(run?.errorJson)).not.toContain("stack");
  });

  it("marks remote timeouts as failed with sanitized error metadata", async () => {
    const currentApp = getApp(app);
    const deps = await prepareJobRunDependencies(getDatabaseService(databaseService), {
      path: "/jobs/slow",
      timeoutMs: 100
    });
    const admin = await loginAsAdmin(currentApp);

    await request(currentApp.getHttpServer())
      .post(`/app-jobs/${deps.appJobDefinitionId}/run`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ installationId: deps.appInstallationId, runKey: "manual:timeout" })
      .expect(201)
      .expect((response) => {
        expect(response.body).toMatchObject({ status: APP_JOB_RUN_STATUS.FAILED, remoteStatus: null });
      });

    const [run] = await getDatabaseService(databaseService).db
      .select()
      .from(appJobRuns)
      .where(eq(appJobRuns.runKey, "manual:timeout"));
    expect(run?.errorJson).toMatchObject({ message: "Remote app job timed out", code: "REMOTE_APP_JOB_UNAVAILABLE" });
  });

  it("rejects inactive installations", async () => {
    const currentApp = getApp(app);
    const deps = await prepareJobRunDependencies(getDatabaseService(databaseService), {
      installationStatus: APP_INSTALLATION_STATUS.UNINSTALLED
    });
    const admin = await loginAsAdmin(currentApp);

    await request(currentApp.getHttpServer())
      .post(`/app-jobs/${deps.appJobDefinitionId}/run`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ installationId: deps.appInstallationId, runKey: "manual:inactive" })
      .expect(403);

    expect(remoteRequests).toHaveLength(0);
  });

  it("does not execute duplicate run keys twice", async () => {
    const currentApp = getApp(app);
    const deps = await prepareJobRunDependencies(getDatabaseService(databaseService));
    const admin = await loginAsAdmin(currentApp);
    const payload = { installationId: deps.appInstallationId, runKey: "manual:duplicate" };

    await request(currentApp.getHttpServer())
      .post(`/app-jobs/${deps.appJobDefinitionId}/run`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send(payload)
      .expect(201);

    await request(currentApp.getHttpServer())
      .post(`/app-jobs/${deps.appJobDefinitionId}/run`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send(payload)
      .expect(409);

    expect(remoteRequests).toHaveLength(1);
    const runs = await getDatabaseService(databaseService).db
      .select()
      .from(appJobRuns)
      .where(eq(appJobRuns.runKey, payload.runKey));
    expect(runs).toHaveLength(1);
  });
});

describeDatabase("App jobs scheduler service (integration)", () => {
  let databaseService: DatabaseService | undefined;
  let service: AppJobsService;
  let remoteServer: Server | undefined;
  let remoteRequests: RemoteJobRequestRecord[] = [];

  beforeAll(async () => {
    remoteServer = createServer((req, res) => {
      void handleRemoteJobRequest(req, res, remoteRequests);
    });
    await new Promise<void>((resolveServer) => remoteServer?.listen(4011, resolveServer));
  });

  beforeEach(async () => {
    remoteRequests = [];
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
    await new Promise<void>((resolveServer, reject) => {
      if (!remoteServer) {
        resolveServer();
        return;
      }
      remoteServer.close((error) => (error ? reject(error) : resolveServer()));
    });
    await resetDatabase();
  });

  it("executes one due enabled job for an active installation with trusted headers", async () => {
    const deps = await prepareJobRunDependencies(getDatabaseService(databaseService));

    const result = await service.runDueJobs(new Date("2026-01-01T10:30:00.000Z"));

    expect(result).toMatchObject({ considered: 1, executed: 1, failed: 0, skipped: 0 });
    expect(remoteRequests).toHaveLength(1);
    const remoteRequest = remoteRequests[0];
    expect(remoteRequest?.headers["x-meshflow-user-id"]).toBe(deps.userId);
    expect(remoteRequest?.headers["x-meshflow-installation-id"]).toBe(deps.appInstallationId);
    expect(remoteRequest?.headers["x-meshflow-app-id"]).toBe(deps.appId);
    expect(remoteRequest?.headers["x-meshflow-app-version"]).toBe("1.0.0");
    expect(remoteRequest?.headers["x-meshflow-job-id"]).toBe("daily-summary");

    const [run] = await getDatabaseService(databaseService).db
      .select()
      .from(appJobRuns)
      .where(eq(appJobRuns.runKey, `daily:daily-summary:${deps.appInstallationId}:2026-01-01`));
    expect(run).toMatchObject({ status: APP_JOB_RUN_STATUS.SUCCEEDED, remoteStatus: 204 });
    expect(run?.scheduledFor?.toISOString()).toBe("2026-01-01T10:00:00.000Z");
  });

  it("does not create a run for a disabled job", async () => {
    await prepareJobRunDependencies(getDatabaseService(databaseService), { enabled: false });

    const result = await service.runDueJobs(new Date("2026-01-01T10:30:00.000Z"));

    expect(result).toMatchObject({ considered: 0, executed: 0, failed: 0, skipped: 0 });
    expect(remoteRequests).toHaveLength(0);
    const runs = await getDatabaseService(databaseService).db.select().from(appJobRuns);
    expect(runs).toHaveLength(0);
  });

  it("does not create a run for an uninstalled installation", async () => {
    await prepareJobRunDependencies(getDatabaseService(databaseService), {
      installationStatus: APP_INSTALLATION_STATUS.UNINSTALLED
    });

    const result = await service.runDueJobs(new Date("2026-01-01T10:30:00.000Z"));

    expect(result).toMatchObject({ considered: 0, executed: 0, failed: 0, skipped: 0 });
    expect(remoteRequests).toHaveLength(0);
    const runs = await getDatabaseService(databaseService).db.select().from(appJobRuns);
    expect(runs).toHaveLength(0);
  });

  it("does not duplicate remote calls or runs for the same daily window", async () => {
    const deps = await prepareJobRunDependencies(getDatabaseService(databaseService));
    const now = new Date("2026-01-01T10:30:00.000Z");

    await service.runDueJobs(now);
    const secondResult = await service.runDueJobs(now);

    expect(secondResult).toMatchObject({ considered: 1, executed: 0, failed: 0, skipped: 1 });
    expect(remoteRequests).toHaveLength(1);
    const runs = await getDatabaseService(databaseService).db
      .select()
      .from(appJobRuns)
      .where(eq(appJobRuns.runKey, `daily:daily-summary:${deps.appInstallationId}:2026-01-01`));
    expect(runs).toHaveLength(1);
  });

  it("creates a failed run for remote failures and continues to other due jobs", async () => {
    const failedDeps = await prepareJobRunDependencies(getDatabaseService(databaseService), {
      path: "/jobs/remote-error"
    });
    const succeededDeps = await prepareJobRunDependencies(getDatabaseService(databaseService), {
      jobId: "daily-summary-success"
    });

    const result = await service.runDueJobs(new Date("2026-01-01T10:30:00.000Z"));

    expect(result).toMatchObject({ considered: 2, executed: 2, failed: 1, skipped: 0 });
    expect(remoteRequests).toHaveLength(2);

    const failedRuns = await getDatabaseService(databaseService).db
      .select()
      .from(appJobRuns)
      .where(eq(appJobRuns.runKey, `daily:daily-summary:${failedDeps.appInstallationId}:2026-01-01`));
    expect(failedRuns).toHaveLength(1);
    expect(failedRuns[0]).toMatchObject({ status: APP_JOB_RUN_STATUS.FAILED, remoteStatus: 500 });

    const succeededRuns = await getDatabaseService(databaseService).db
      .select()
      .from(appJobRuns)
      .where(eq(appJobRuns.runKey, `daily:daily-summary-success:${succeededDeps.appInstallationId}:2026-01-01`));
    expect(succeededRuns).toHaveLength(1);
    expect(succeededRuns[0]).toMatchObject({ status: APP_JOB_RUN_STATUS.SUCCEEDED, remoteStatus: 204 });
  });

  it("skips non-UTC daily schedules without creating a run", async () => {
    await prepareJobRunDependencies(getDatabaseService(databaseService), {
      scheduleJson: { type: "daily", time: "10:00", timezone: "America/Argentina/Buenos_Aires" }
    });

    const result = await service.runDueJobs(new Date("2026-01-01T10:30:00.000Z"));

    expect(result).toMatchObject({ considered: 1, executed: 0, failed: 0, skipped: 1 });
    expect(remoteRequests).toHaveLength(0);
    const runs = await getDatabaseService(databaseService).db.select().from(appJobRuns);
    expect(runs).toHaveLength(0);
  });
});

async function prepareJobRunDependencies(
  databaseService: DatabaseService,
  options: PreparedJobRunOptions = {}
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
      baseUrl: "http://localhost:4011",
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
      userId: user.id,
      status: options.installationStatus ?? APP_INSTALLATION_STATUS.INSTALLED
    })
    .returning();

  const [appJobDefinition] = await databaseService.db
    .insert(appJobDefinitions)
    .values({
      appVersionId: appVersion.id,
      jobId: options.jobId ?? "daily-summary",
      name: "Daily summary",
      path: options.path ?? "/jobs/daily-summary",
      method: "POST",
      scheduleJson: options.scheduleJson ?? { type: "daily", time: "10:00", timezone: "UTC" },
      enabled: options.enabled ?? true,
      timeoutMs: options.timeoutMs ?? 30000
    })
    .returning();

  if (!appInstallation || !appJobDefinition) {
    throw new Error("Failed to create job run test installation or job definition");
  }

  return {
    appId,
    userId: user.id,
    appInstallationId: appInstallation.id,
    appJobDefinitionId: appJobDefinition.id
  };
}

async function handleRemoteJobRequest(
  req: IncomingMessage,
  res: ServerResponse,
  remoteRequests: RemoteJobRequestRecord[]
): Promise<void> {
  const body = await readIncomingBody(req);
  remoteRequests.push({ method: req.method ?? "GET", url: req.url ?? "/", headers: req.headers, body });

  if (req.url === "/jobs/daily-summary") {
    res.statusCode = 204;
    res.setHeader("set-cookie", "remote_cookie=secret");
    res.setHeader("authorization", "Bearer remote-secret");
    res.end();
    return;
  }

  if (req.url === "/jobs/remote-error") {
    res.statusCode = 500;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ message: "boom", stack: "stack trace", serviceToken: "mfst_errorsecret" }));
    return;
  }

  if (req.url === "/jobs/slow") {
    setTimeout(() => {
      res.statusCode = 200;
      res.end();
    }, 300);
    return;
  }

  res.statusCode = 404;
  res.end();
}

async function readIncomingBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    if (Buffer.isBuffer(chunk)) {
      chunks.push(chunk);
    } else if (typeof chunk === "string") {
      chunks.push(Buffer.from(chunk));
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function loginAsAdmin(app: INestApplication): Promise<AuthResponseBody> {
  return login(app, process.env.ADMIN_EMAIL ?? "", process.env.ADMIN_PASSWORD ?? "");
}

async function registerUser(app: INestApplication, email: string): Promise<AuthResponseBody> {
  const response = await request(app.getHttpServer())
    .post("/auth/register")
    .send({ email, password: "created-user-password", displayName: email })
    .expect(201);
  return response.body as AuthResponseBody;
}

async function login(app: INestApplication, email: string, password: string): Promise<AuthResponseBody> {
  const response = await request(app.getHttpServer()).post("/auth/login").send({ email, password }).expect(201);
  return response.body as AuthResponseBody;
}

function getApp(app: INestApplication | undefined): INestApplication {
  if (!app) {
    throw new Error("Test app was not initialized");
  }
  return app;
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
      audit_logs,
      users
    cascade
  `));
  await databaseService.onModuleDestroy();
}
