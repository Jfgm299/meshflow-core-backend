import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { inArray, sql } from "drizzle-orm";
import * as request from "supertest";
import { DatabaseService } from "../src/database/database.service";
import { appRecords, auditLogs, eventLogs } from "../src/database/schema";
import { AUDIT_ACTION } from "../src/modules/audit/audit.types";
import { EVENT_TYPE } from "../src/modules/events/events.types";
import { ServiceTokensService } from "../src/modules/service-tokens/service-tokens.service";
import { createTestApp as createConfiguredTestApp } from "./create-test-app";

const RUN_DATABASE_INTEGRATION_TESTS = process.env.RUN_DATABASE_INTEGRATION_TESTS === "true";
const describeDatabase = RUN_DATABASE_INTEGRATION_TESTS ? describe : describe.skip;

interface AuthResponseBody {
  accessToken: string;
  user: UserResponseBody;
}

interface UserResponseBody {
  id: string;
  email: string;
  roles: string[];
}

interface InstalledAppResponseBody {
  appId: string;
  status: string;
}

interface SyncResponseBody {
  syncedApps: number;
  syncedVersions: number;
  failedApps: unknown[];
}

interface StorageRecordResponseBody {
  id: string;
  appId: string;
  userId: string;
  collection: string;
  data: unknown;
  deletedAt: string | null;
}

interface RemoteStorageResult {
  usedCoreStorageApi: boolean;
  created: StorageRecordResponseBody;
  listed: StorageRecordResponseBody[];
  read: StorageRecordResponseBody;
  updated: StorageRecordResponseBody;
  deleted: StorageRecordResponseBody;
}

interface RemoteAppState {
  app: INestApplication | undefined;
  serviceToken: string | undefined;
}

describeDatabase("V1 backend verification (integration)", () => {
  let app: INestApplication | undefined;
  let databaseService: DatabaseService | undefined;
  let remoteServer: Server | undefined;
  const remoteState: RemoteAppState = { app: undefined, serviceToken: undefined };

  beforeAll(async () => {
    remoteServer = createServer((req, res) => {
      void handleRemoteAppRequest(req, res, remoteState);
    });
    await new Promise<void>((resolveServer) => remoteServer?.listen(14010, resolveServer));
  });

  beforeEach(async () => {
    await resetDatabase();
    app = await createTestApp();
    remoteState.app = app;
    remoteState.serviceToken = undefined;
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
  });

  afterEach(async () => {
    remoteState.app = undefined;
    remoteState.serviceToken = undefined;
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
    process.env.REGISTRY_SOURCES = "";
  });

  it("verifies the V1 sync-install-gateway-storage-uninstall flow with a controlled mock app", async () => {
    if (!app || !databaseService) {
      throw new Error("Test app was not initialized");
    }

    await request(app.getHttpServer())
      .get("/health")
      .expect(200)
      .expect({ status: "ok", dependencies: { database: "up" } });

    const admin = await loginAsAdmin(app);
    expect(admin.user.roles).toEqual(expect.arrayContaining(["admin", "user"]));
    await expectInstalledCoreApps(app, admin.accessToken);

    await request(app.getHttpServer())
      .post("/app-store/sync")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201)
      .expect((response) => {
        const body = response.body as SyncResponseBody;
        expect(body).toEqual({ syncedApps: 1, syncedVersions: 1, failedApps: [] });
      });

    await installExpenses(app, admin.accessToken);

    const otherUser = await createUser(app, admin.accessToken, "v1-other@meshflow.local");
    const otherLogin = await login(app, otherUser.email, "created-user-password");
    await installExpenses(app, otherLogin.accessToken);

    const serviceTokensService = app.get(ServiceTokensService);
    const issuedToken = await serviceTokensService.issueToken({ appId: "expenses", scopes: ["storage:read", "storage:write"] });
    remoteState.serviceToken = issuedToken.token;

    await request(app.getHttpServer())
      .post("/apps/expenses/api/core-storage-crud")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ trigger: "gateway" })
      .expect(200)
      .expect((response) => {
        const body = response.body as RemoteStorageResult;
        expect(body.usedCoreStorageApi).toBe(true);
        expect(body.created).toMatchObject({ appId: "expenses", userId: admin.user.id, collection: "expenses" });
        expect(body.listed.map((record) => record.id)).toContain(body.created.id);
        expect(body.read.id).toBe(body.created.id);
        expect(body.updated.data).toEqual({ amount: 25, currency: "USD" });
        expect(body.deleted.deletedAt).not.toBeNull();
      });

    const recordsBeforeUninstall = await databaseService.db.select({ id: appRecords.id }).from(appRecords);
    expect(recordsBeforeUninstall).toHaveLength(1);

    await request(app.getHttpServer()).delete("/my/apps/expenses").set("Authorization", `Bearer ${admin.accessToken}`).expect(200);

    await request(app.getHttpServer())
      .get("/apps/expenses/api/health")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(recordsPath(admin.user.id))
      .set("Authorization", `Bearer ${issuedToken.token}`)
      .send({ data: { amount: 99, currency: "USD" } })
      .expect(403);

    await expectCriticalAuditAndEventLogs(databaseService);
    expect(JSON.stringify(await readCriticalLogs(databaseService))).not.toContain("mfst_");
  });
});

async function handleRemoteAppRequest(
  req: IncomingMessage,
  res: ServerResponse,
  state: RemoteAppState
): Promise<void> {
  if (req.url === "/health" || req.url === "/api/health") {
    sendJson(res, 200, { status: "ok" });
    return;
  }

  if (req.url === "/core-storage-crud" && req.method === "POST") {
    await readIncomingBody(req);
    const app = requireInitialized(state.app, "Core app is not available to mock app");
    const serviceToken = requireInitialized(state.serviceToken, "Service token is not available to mock app");
    const userId = requireHeader(req.headers["x-meshflow-user-id"], "x-meshflow-user-id");
    const result = await exerciseStorageApi(app, userId, serviceToken);
    sendJson(res, 200, result);
    return;
  }

  sendJson(res, 404, { message: "not found" });
}

async function exerciseStorageApi(
  app: INestApplication,
  userId: string,
  serviceToken: string
): Promise<RemoteStorageResult> {
  const created = await request(app.getHttpServer())
    .post(recordsPath(userId))
    .set("Authorization", `Bearer ${serviceToken}`)
    .send({ data: { amount: 20, currency: "USD" } })
    .expect(201)
    .then((response) => response.body as StorageRecordResponseBody);

  const listed = await request(app.getHttpServer())
    .get(recordsPath(userId))
    .set("Authorization", `Bearer ${serviceToken}`)
    .expect(200)
    .then((response) => response.body as StorageRecordResponseBody[]);

  const read = await request(app.getHttpServer())
    .get(`${recordsPath(userId)}/${created.id}`)
    .set("Authorization", `Bearer ${serviceToken}`)
    .expect(200)
    .then((response) => response.body as StorageRecordResponseBody);

  const updated = await request(app.getHttpServer())
    .patch(`${recordsPath(userId)}/${created.id}`)
    .set("Authorization", `Bearer ${serviceToken}`)
    .send({ data: { amount: 25, currency: "USD" } })
    .expect(200)
    .then((response) => response.body as StorageRecordResponseBody);

  const deleted = await request(app.getHttpServer())
    .delete(`${recordsPath(userId)}/${created.id}`)
    .set("Authorization", `Bearer ${serviceToken}`)
    .expect(200)
    .then((response) => response.body as StorageRecordResponseBody);

  return { usedCoreStorageApi: true, created, listed, read, updated, deleted };
}

async function expectInstalledCoreApps(app: INestApplication, accessToken: string): Promise<void> {
  await request(app.getHttpServer())
    .get("/my/apps")
    .set("Authorization", `Bearer ${accessToken}`)
    .expect(200)
    .expect((response) => {
      const apps = response.body as InstalledAppResponseBody[];
      expect(apps.map((installedApp) => installedApp.appId)).toEqual(expect.arrayContaining(["app-store", "settings"]));
    });
}

async function expectCriticalAuditAndEventLogs(databaseService: DatabaseService): Promise<void> {
  const logs = await readCriticalLogs(databaseService);
  const actions = logs.audit.map((log) => log.action);
  const eventTypes = logs.events.map((eventLog) => eventLog.eventType);

  expect(actions).toEqual(expect.arrayContaining([AUDIT_ACTION.APP_INSTALL, AUDIT_ACTION.APP_UNINSTALL]));
  expect(actions).toEqual(expect.arrayContaining([AUDIT_ACTION.GATEWAY_REQUEST]));
  expect(actions).toEqual(
    expect.arrayContaining([
      AUDIT_ACTION.STORAGE_RECORD_CREATE,
      AUDIT_ACTION.STORAGE_RECORD_UPDATE,
      AUDIT_ACTION.STORAGE_RECORD_DELETE
    ])
  );
  expect(eventTypes).toEqual(
    expect.arrayContaining([
      EVENT_TYPE.STORAGE_RECORD_CREATED,
      EVENT_TYPE.STORAGE_RECORD_UPDATED,
      EVENT_TYPE.STORAGE_RECORD_DELETED
    ])
  );
}

async function readCriticalLogs(
  databaseService: DatabaseService
): Promise<{ audit: Array<{ action: string }>; events: Array<{ eventType: string }> }> {
  const [audit, events] = await Promise.all([
    databaseService.db
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(
        inArray(auditLogs.action, [
          AUDIT_ACTION.APP_INSTALL,
          AUDIT_ACTION.APP_UNINSTALL,
          AUDIT_ACTION.GATEWAY_REQUEST,
          AUDIT_ACTION.STORAGE_RECORD_CREATE,
          AUDIT_ACTION.STORAGE_RECORD_UPDATE,
          AUDIT_ACTION.STORAGE_RECORD_DELETE
        ])
      ),
    databaseService.db
      .select({ eventType: eventLogs.eventType })
      .from(eventLogs)
      .where(
        inArray(eventLogs.eventType, [
          EVENT_TYPE.STORAGE_RECORD_CREATED,
          EVENT_TYPE.STORAGE_RECORD_UPDATED,
          EVENT_TYPE.STORAGE_RECORD_DELETED
        ])
      )
  ]);
  return { audit, events };
}

async function loginAsAdmin(app: INestApplication): Promise<AuthResponseBody> {
  return login(app, process.env.ADMIN_EMAIL ?? "", process.env.ADMIN_PASSWORD ?? "");
}

async function login(app: INestApplication, email: string, password: string): Promise<AuthResponseBody> {
  const loginResponse = await request(app.getHttpServer()).post("/auth/login").send({ email, password }).expect(201);
  return loginResponse.body as AuthResponseBody;
}

async function createUser(app: INestApplication, accessToken: string, email: string): Promise<UserResponseBody> {
  const response = await request(app.getHttpServer())
    .post("/users")
    .set("Authorization", `Bearer ${accessToken}`)
    .send({ email, password: "created-user-password", displayName: email })
    .expect(201);
  return response.body as UserResponseBody;
}

async function installExpenses(app: INestApplication, accessToken: string): Promise<void> {
  await request(app.getHttpServer()).post("/my/apps/expenses/install").set("Authorization", `Bearer ${accessToken}`).expect(201);
}

function recordsPath(userId: string): string {
  return `/internal/storage/apps/expenses/users/${userId}/collections/expenses/records`;
}

function fixtureUrl(registryFixture: string): string {
  return pathToFileURL(resolve(process.cwd(), "test/fixtures/registry", registryFixture)).toString();
}

async function createTestApp(): Promise<INestApplication> {
  process.env.REGISTRY_SOURCES = fixtureUrl("valid-registry.json");
  return createConfiguredTestApp();
}

function createDatabaseService(): DatabaseService {
  return new DatabaseService(new ConfigService({ DATABASE_URL: process.env.DATABASE_URL }));
}

function requireInitialized<T>(value: T | undefined, message: string): T {
  if (value === undefined) {
    throw new Error(message);
  }
  return value;
}

function requireHeader(value: string | string[] | undefined, name: string): string {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0];
  }
  throw new Error(`Missing required header ${name}`);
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

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
}

async function resetDatabase(): Promise<void> {
  const databaseService = createDatabaseService();
  await databaseService.onModuleInit();
  await databaseService.db.execute(sql.raw(`
    truncate table
      app_records,
      event_logs,
      audit_logs,
      service_tokens,
      app_settings,
      app_installations,
      app_collections,
      app_permissions,
      app_versions,
      app_definitions,
      user_sessions,
      user_roles,
      roles,
      users
    cascade
  `));
  await databaseService.onModuleDestroy();
}
