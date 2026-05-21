import { createServer, type Server } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { eq, sql } from "drizzle-orm";
import * as request from "supertest";
import { DatabaseService } from "../src/database/database.service";
import { appDefinitions, appRecords, auditLogs, eventLogs } from "../src/database/schema";
import { AuditService } from "../src/modules/audit/audit.service";
import { AUDIT_ACTION, AUDIT_TARGET_TYPE } from "../src/modules/audit/audit.types";
import { EventsService } from "../src/modules/events/events.service";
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

interface StorageRecordResponseBody {
  id: string;
  appId: string;
  userId: string;
  collection: string;
  data: unknown;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

interface PreparedStorageApp {
  admin: AuthResponseBody;
  token: string;
  readToken: string;
  writeToken: string;
}

describeDatabase("App storage (integration)", () => {
  let app: INestApplication | undefined;
  let databaseService: DatabaseService | undefined;
  let healthServer: Server | undefined;

  beforeAll(async () => {
    healthServer = createServer((_req, res) => {
      res.statusCode = 200;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ status: "ok" }));
    });
    await new Promise<void>((resolveServer) => healthServer?.listen(14010, resolveServer));
  });

  beforeEach(async () => {
    await resetDatabase();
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
      if (!healthServer) {
        resolveServer();
        return;
      }
      healthServer.close((error) => (error ? reject(error) : resolveServer()));
    });
    await resetDatabase();
    process.env.REGISTRY_SOURCES = "";
  });

  it("creates a valid record with storage:write and returns the record view", async () => {
    app = await createTestApp();
    const { admin, writeToken } = await prepareStorageApp(app);

    const record = await createExpenseRecord(app, admin.user.id, writeToken, { amount: 12.5, currency: "USD" });

    expect(record).toMatchObject({
      appId: "expenses",
      userId: admin.user.id,
      collection: "expenses",
      data: { amount: 12.5, currency: "USD" },
      deletedAt: null
    });
    expect(record.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Date(record.createdAt).toString()).not.toBe("Invalid Date");
  });

  it("rejects missing, invalid, and read-only tokens for writes", async () => {
    app = await createTestApp();
    const { admin, readToken } = await prepareStorageApp(app);
    const path = recordsPath(admin.user.id);

    await request(app.getHttpServer()).post(path).send(validExpense()).expect(401);
    await request(app.getHttpServer())
      .post(path)
      .set("Authorization", "Bearer mfst_invalid")
      .send(validExpense())
      .expect(401);
    await request(app.getHttpServer())
      .post(path)
      .set("Authorization", `Bearer ${readToken}`)
      .send(validExpense())
      .expect(403);
  });

  it("rejects target users without active installation and users after uninstall", async () => {
    app = await createTestApp();
    const { admin, writeToken } = await prepareStorageApp(app);
    const otherUser = await createUser(app, admin.accessToken, "storage-no-install@meshflow.local");

    await request(app.getHttpServer())
      .post(recordsPath(otherUser.id))
      .set("Authorization", `Bearer ${writeToken}`)
      .send(validExpense())
      .expect(403);

    const installedOtherUser = await createUser(app, admin.accessToken, "storage-installed-other@meshflow.local");
    const installedOtherLogin = await login(app, installedOtherUser.email, "created-user-password");
    await installExpenses(app, installedOtherLogin.accessToken);
    await request(app.getHttpServer())
      .delete("/my/apps/expenses")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(recordsPath(admin.user.id))
      .set("Authorization", `Bearer ${writeToken}`)
      .send(validExpense())
      .expect(403);
  });

  it("rejects unknown collections and invalid schema payloads without rows, audit, or events", async () => {
    app = await createTestApp();
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const { admin, writeToken } = await prepareStorageApp(app);

    await request(app.getHttpServer())
      .post(`/internal/storage/apps/expenses/users/${admin.user.id}/collections/missing/records`)
      .set("Authorization", `Bearer ${writeToken}`)
      .send(validExpense())
      .expect(404);

    await request(app.getHttpServer())
      .post(recordsPath(admin.user.id))
      .set("Authorization", `Bearer ${writeToken}`)
      .send({ data: { amount: "not-a-number", currency: "USD", leaked: true } })
      .expect(400);

    await expectStorageSideEffectCounts(databaseService, 0, 0, 0);
  });

  it("writes minimal audit and event logs for creates without token or data leakage", async () => {
    app = await createTestApp();
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const { admin, writeToken } = await prepareStorageApp(app);

    const record = await createExpenseRecord(app, admin.user.id, writeToken, { amount: 99, currency: "EUR" });
    const serializedLogs = JSON.stringify(await readAuditAndEventLogs(databaseService));
    const logs = await readAuditAndEventLogs(databaseService);

    expect(serializedLogs).toContain("storage.record.create");
    expect(serializedLogs).toContain("storage.record.created");
    expect(serializedLogs).toContain(record.id);
    expect(serializedLogs).toContain("expenses");
    expect(serializedLogs).not.toContain(writeToken);
    expect(serializedLogs).not.toContain("mfst_");
    expect(serializedLogs).not.toContain('"amount":99');
    expect(serializedLogs).not.toContain('"currency":"EUR"');
    expect(logs.audit).toHaveLength(1);
    expect(logs.events).toHaveLength(1);
    expect(logs.audit[0]).toMatchObject({
      actorType: "app",
      action: AUDIT_ACTION.STORAGE_RECORD_CREATE,
      targetType: AUDIT_TARGET_TYPE.APP_RECORD,
      targetId: record.id,
      metadata: { appId: "expenses", userId: admin.user.id, collection: "expenses" }
    });
    expect(logs.events[0]).toMatchObject({
      eventType: EVENT_TYPE.STORAGE_RECORD_CREATED,
      userId: admin.user.id,
      payload: { recordId: record.id, collection: "expenses" }
    });
    expect(extractCreatedAt(logs.audit[0])).toBeInstanceOf(Date);
    expect(extractCreatedAt(logs.events[0])).toBeInstanceOf(Date);
  });

  it("lists same app/user/collection records with valid pagination and rejects invalid pagination", async () => {
    app = await createTestApp();
    const { admin, token, writeToken } = await prepareStorageApp(app);
    await createExpenseRecord(app, admin.user.id, writeToken, { amount: 1, currency: "USD" });
    const second = await createExpenseRecord(app, admin.user.id, writeToken, { amount: 2, currency: "USD" });

    await request(app.getHttpServer())
      .get(`${recordsPath(admin.user.id)}?limit=1&offset=1`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200)
      .expect((response) => {
        const body = response.body as StorageRecordResponseBody[];
        expect(body).toHaveLength(1);
        expect(body[0]?.id).toBe(second.id);
      });

    await request(app.getHttpServer())
      .get(`${recordsPath(admin.user.id)}?limit=-1`)
      .set("Authorization", `Bearer ${token}`)
      .expect(400);
    await request(app.getHttpServer())
      .get(`${recordsPath(admin.user.id)}?offset=1.5`)
      .set("Authorization", `Bearer ${token}`)
      .expect(400);
    await request(app.getHttpServer())
      .get(`${recordsPath(admin.user.id)}?limit=101`)
      .set("Authorization", `Bearer ${token}`)
      .expect(400);
    await request(app.getHttpServer())
      .get(`${recordsPath(admin.user.id)}?limit=1&unexpected=true`)
      .set("Authorization", `Bearer ${token}`)
      .expect(400)
      .expect((response) => {
        expect(response.body).toMatchObject({ error: { code: "VALIDATION_FAILED" } });
      });
  });

  it("rejects invalid storage write bodies at the public boundary", async () => {
    app = await createTestApp();
    const { admin, writeToken } = await prepareStorageApp(app);

    await request(app.getHttpServer())
      .post(recordsPath(admin.user.id))
      .set("Authorization", `Bearer ${writeToken}`)
      .send({ payload: validExpense().data })
      .expect(400)
      .expect((response) => {
        expect(response.body).toMatchObject({ error: { code: "VALIDATION_FAILED" } });
      });
  });

  it("list excludes deleted records and requires storage:read", async () => {
    app = await createTestApp();
    const { admin, readToken, writeToken } = await prepareStorageApp(app);
    const active = await createExpenseRecord(app, admin.user.id, writeToken, { amount: 1, currency: "USD" });
    const deleted = await createExpenseRecord(app, admin.user.id, writeToken, { amount: 2, currency: "USD" });
    await request(app.getHttpServer())
      .delete(`${recordsPath(admin.user.id)}/${deleted.id}`)
      .set("Authorization", `Bearer ${writeToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(recordsPath(admin.user.id))
      .set("Authorization", `Bearer ${writeToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(recordsPath(admin.user.id))
      .set("Authorization", `Bearer ${readToken}`)
      .expect(200)
      .expect((response) => {
        const body = response.body as StorageRecordResponseBody[];
        expect(body.map((record) => record.id)).toEqual([active.id]);
      });
  });

  it("gets existing records and returns 404 for missing, deleted, wrong user, or wrong collection", async () => {
    app = await createTestApp();
    const { admin, token, writeToken } = await prepareStorageApp(app);
    const otherUser = await createUser(app, admin.accessToken, "storage-get-other@meshflow.local");
    const otherLogin = await login(app, otherUser.email, "created-user-password");
    await installExpenses(app, otherLogin.accessToken);
    const record = await createExpenseRecord(app, admin.user.id, writeToken, { amount: 10, currency: "USD" });
    const deleted = await createExpenseRecord(app, admin.user.id, writeToken, { amount: 11, currency: "USD" });
    await request(app.getHttpServer())
      .delete(`${recordsPath(admin.user.id)}/${deleted.id}`)
      .set("Authorization", `Bearer ${writeToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`${recordsPath(admin.user.id)}/${record.id}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200)
      .expect((response) => expect((response.body as StorageRecordResponseBody).id).toBe(record.id));
    await request(app.getHttpServer())
      .get(`${recordsPath(admin.user.id)}/00000000-0000-0000-0000-000000000000`)
      .set("Authorization", `Bearer ${token}`)
      .expect(404);
    await request(app.getHttpServer())
      .get(`${recordsPath(admin.user.id)}/${deleted.id}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(404);
    await request(app.getHttpServer())
      .get(`${recordsPath(otherUser.id)}/${record.id}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(404);
    await request(app.getHttpServer())
      .get(`/internal/storage/apps/expenses/users/${admin.user.id}/collections/missing/records/${record.id}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(404);
  });

  it("updates valid replacements, rejects invalid replacements atomically, and writes audit/events", async () => {
    app = await createTestApp();
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const { admin, writeToken } = await prepareStorageApp(app);
    const record = await createExpenseRecord(app, admin.user.id, writeToken, { amount: 3, currency: "USD" });

    const updated = await request(app.getHttpServer())
      .patch(`${recordsPath(admin.user.id)}/${record.id}`)
      .set("Authorization", `Bearer ${writeToken}`)
      .send({ data: { amount: 4, currency: "ARS" } })
      .expect(200)
      .then((response) => response.body as StorageRecordResponseBody);
    expect(updated.data).toEqual({ amount: 4, currency: "ARS" });
    expect(Date.parse(updated.updatedAt)).toBeGreaterThanOrEqual(Date.parse(record.updatedAt));

    const countsAfterValidUpdate = await readStorageSideEffectCounts(databaseService);
    await request(app.getHttpServer())
      .patch(`${recordsPath(admin.user.id)}/${record.id}`)
      .set("Authorization", `Bearer ${writeToken}`)
      .send({ data: { amount: "invalid", currency: "ARS" } })
      .expect(400);

    const [storedRecord] = await databaseService.db.select().from(appRecords).where(eq(appRecords.id, record.id));
    expect(storedRecord?.data).toEqual({ amount: 4, currency: "ARS" });
    await expectStorageSideEffectCounts(databaseService, countsAfterValidUpdate.records, countsAfterValidUpdate.audit, countsAfterValidUpdate.events);

    const serializedLogs = JSON.stringify(await readAuditAndEventLogs(databaseService));
    const logs = await readAuditAndEventLogs(databaseService);
    expect(serializedLogs).toContain("storage.record.update");
    expect(serializedLogs).toContain("storage.record.updated");
    expect(logs.audit.filter((log) => extractAction(log) === AUDIT_ACTION.STORAGE_RECORD_UPDATE)).toHaveLength(1);
    expect(logs.events.filter((log) => extractEventType(log) === EVENT_TYPE.STORAGE_RECORD_UPDATED)).toHaveLength(1);
  });

  it("rejects updates for deleted or wrong-user records and requires storage:write", async () => {
    app = await createTestApp();
    const { admin, readToken, writeToken } = await prepareStorageApp(app);
    const otherUser = await createUser(app, admin.accessToken, "storage-update-other@meshflow.local");
    const otherLogin = await login(app, otherUser.email, "created-user-password");
    await installExpenses(app, otherLogin.accessToken);
    const record = await createExpenseRecord(app, admin.user.id, writeToken, { amount: 5, currency: "USD" });
    const deleted = await createExpenseRecord(app, admin.user.id, writeToken, { amount: 6, currency: "USD" });
    await request(app.getHttpServer())
      .delete(`${recordsPath(admin.user.id)}/${deleted.id}`)
      .set("Authorization", `Bearer ${writeToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`${recordsPath(admin.user.id)}/${record.id}`)
      .set("Authorization", `Bearer ${readToken}`)
      .send({ data: { amount: 7, currency: "USD" } })
      .expect(403);
    await request(app.getHttpServer())
      .patch(`${recordsPath(admin.user.id)}/${deleted.id}`)
      .set("Authorization", `Bearer ${writeToken}`)
      .send({ data: { amount: 7, currency: "USD" } })
      .expect(404);
    await request(app.getHttpServer())
      .patch(`${recordsPath(otherUser.id)}/${record.id}`)
      .set("Authorization", `Bearer ${writeToken}`)
      .send({ data: { amount: 7, currency: "USD" } })
      .expect(404);
  });

  it("soft-deletes records, keeps the DB row, rejects repeated deletes, and writes audit/events", async () => {
    app = await createTestApp();
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const { admin, writeToken, readToken } = await prepareStorageApp(app);
    const record = await createExpenseRecord(app, admin.user.id, writeToken, { amount: 8, currency: "USD" });

    const deleted = await request(app.getHttpServer())
      .delete(`${recordsPath(admin.user.id)}/${record.id}`)
      .set("Authorization", `Bearer ${writeToken}`)
      .expect(200)
      .then((response) => response.body as StorageRecordResponseBody);
    expect(deleted.deletedAt).not.toBeNull();

    const [storedRecord] = await databaseService.db.select().from(appRecords).where(eq(appRecords.id, record.id));
    expect(storedRecord?.deletedAt).toBeInstanceOf(Date);

    await request(app.getHttpServer())
      .delete(`${recordsPath(admin.user.id)}/${record.id}`)
      .set("Authorization", `Bearer ${writeToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .delete(`${recordsPath(admin.user.id)}/${record.id}`)
      .set("Authorization", `Bearer ${readToken}`)
      .expect(403);

    const serializedLogs = JSON.stringify(await readAuditAndEventLogs(databaseService));
    const logs = await readAuditAndEventLogs(databaseService);
    expect(serializedLogs).toContain("storage.record.delete");
    expect(serializedLogs).toContain("storage.record.deleted");
    expect(logs.audit.filter((log) => extractAction(log) === AUDIT_ACTION.STORAGE_RECORD_DELETE)).toHaveLength(1);
    expect(logs.events.filter((log) => extractEventType(log) === EVENT_TYPE.STORAGE_RECORD_DELETED)).toHaveLength(1);
  });

  it("denies cross-app route/token mismatches and cannot access manually seeded cross-app records", async () => {
    app = await createTestApp();
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const { admin, token } = await prepareStorageApp(app);
    const [settingsDefinition] = await databaseService.db
      .select({ id: appDefinitions.id })
      .from(appDefinitions)
      .where(eq(appDefinitions.appId, "settings"));
    expect(settingsDefinition).toBeDefined();
    const [crossAppRecord] = await databaseService.db
      .insert(appRecords)
      .values({
        appDefinitionId: settingsDefinition?.id ?? "00000000-0000-0000-0000-000000000000",
        userId: admin.user.id,
        collectionName: "expenses",
        data: { amount: 77, currency: "USD" }
      })
      .returning();

    await request(app.getHttpServer())
      .get(`/internal/storage/apps/settings/users/${admin.user.id}/collections/expenses/records`)
      .set("Authorization", `Bearer ${token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`${recordsPath(admin.user.id)}/${crossAppRecord?.id ?? "00000000-0000-0000-0000-000000000000"}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(404);
  });

  it("does not audit/event reads and read metadata never contains tokens or full payload data", async () => {
    app = await createTestApp();
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const { admin, token, writeToken } = await prepareStorageApp(app);
    const record = await createExpenseRecord(app, admin.user.id, writeToken, { amount: 33, currency: "USD" });
    const countsAfterCreate = await readStorageSideEffectCounts(databaseService);

    await request(app.getHttpServer())
      .get(recordsPath(admin.user.id))
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    await request(app.getHttpServer())
      .get(`${recordsPath(admin.user.id)}/${record.id}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    await expectStorageSideEffectCounts(databaseService, countsAfterCreate.records, countsAfterCreate.audit, countsAfterCreate.events);

    const serializedLogs = JSON.stringify(await readAuditAndEventLogs(databaseService));
    expect(serializedLogs).not.toContain(token);
    expect(serializedLogs).not.toContain(writeToken);
    expect(serializedLogs).not.toContain("mfst_");
    expect(serializedLogs).not.toContain('"amount":33');
    expect(serializedLogs).not.toContain('"currency":"USD"');
  });

  it("redacts secrets from serialized audit metadata and event payloads", async () => {
    app = await createTestApp();
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const { admin } = await prepareStorageApp(app);
    const [definition] = await databaseService.db
      .select({ id: appDefinitions.id })
      .from(appDefinitions)
      .where(eq(appDefinitions.appId, "expenses"));
    expect(definition).toBeDefined();

    await app.get(AuditService).record({
      actorType: "app",
      actorId: "service-token-row-id",
      action: AUDIT_ACTION.STORAGE_RECORD_CREATE,
      targetType: AUDIT_TARGET_TYPE.APP_RECORD,
      targetId: "manual-target",
      metadata: unsafeLogObject()
    });
    await app.get(EventsService).record({
      eventType: EVENT_TYPE.STORAGE_RECORD_CREATED,
      appDefinitionId: definition?.id ?? "00000000-0000-0000-0000-000000000000",
      userId: admin.user.id,
      payload: unsafeLogObject()
    });

    const serializedLogs = JSON.stringify(await readAuditAndEventLogs(databaseService));
    expect(serializedLogs).not.toContain("mfst_");
    expect(serializedLogs).not.toContain("eyJ");
    expect(serializedLogs).not.toContain("meshflow_refresh");
    expect(serializedLogs).not.toContain("authorization");
    expect(serializedLogs).not.toContain("super-password");
    expect(serializedLogs).not.toContain("plain-secret");
    expect(serializedLogs).not.toContain("DATABASE_URL=postgres");
    expect(serializedLogs).not.toContain("postgres://meshflow");
    expect(serializedLogs).not.toContain("full-storage-value");
    expect(serializedLogs).toContain("[redacted]");
  });
});

async function createTestApp(): Promise<INestApplication> {
  process.env.REGISTRY_SOURCES = fixtureUrl("valid-registry.json");
  return createConfiguredTestApp();
}

async function prepareStorageApp(app: INestApplication): Promise<PreparedStorageApp> {
  const admin = await loginAsAdmin(app);
  await syncConfiguredRegistry(app, admin.accessToken);
  await installExpenses(app, admin.accessToken);
  const serviceTokensService = app.get(ServiceTokensService);
  const token = await serviceTokensService.issueToken({ appId: "expenses", scopes: ["storage:read", "storage:write"] });
  const readToken = await serviceTokensService.issueToken({ appId: "expenses", scopes: ["storage:read"] });
  const writeToken = await serviceTokensService.issueToken({ appId: "expenses", scopes: ["storage:write"] });
  return { admin, token: token.token, readToken: readToken.token, writeToken: writeToken.token };
}

async function createExpenseRecord(
  app: INestApplication,
  userId: string,
  token: string,
  data: unknown
): Promise<StorageRecordResponseBody> {
  const response = await request(app.getHttpServer())
    .post(recordsPath(userId))
    .set("Authorization", `Bearer ${token}`)
    .send({ data })
    .expect(201);
  return response.body as StorageRecordResponseBody;
}

async function syncConfiguredRegistry(app: INestApplication, accessToken: string): Promise<void> {
  await request(app.getHttpServer())
    .post("/app-store/sync")
    .set("Authorization", `Bearer ${accessToken}`)
    .expect(201)
    .expect((response) => {
      expect(response.body).toMatchObject({ failedApps: [] });
    });
}

async function installExpenses(app: INestApplication, accessToken: string): Promise<void> {
  await request(app.getHttpServer())
    .post("/my/apps/expenses/install")
    .set("Authorization", `Bearer ${accessToken}`)
    .expect(201);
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

function recordsPath(userId: string): string {
  return `/internal/storage/apps/expenses/users/${userId}/collections/expenses/records`;
}

function validExpense(): { data: { amount: number; currency: string } } {
  return { data: { amount: 42, currency: "USD" } };
}

function fixtureUrl(registryFixture: string): string {
  return pathToFileURL(resolve(process.cwd(), "test/fixtures/registry", registryFixture)).toString();
}

function createDatabaseService(): DatabaseService {
  return new DatabaseService(new ConfigService({ DATABASE_URL: process.env.DATABASE_URL }));
}

async function readStorageSideEffectCounts(
  databaseService: DatabaseService
): Promise<{ records: number; audit: number; events: number }> {
  const [records, audit, events] = await Promise.all([
    databaseService.db.select({ id: appRecords.id }).from(appRecords),
    databaseService.db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(eq(auditLogs.targetType, "app_record")),
    databaseService.db
      .select({ id: eventLogs.id })
      .from(eventLogs)
      .where(eq(eventLogs.eventType, "storage.record.created"))
  ]);

  const storageEvents = await databaseService.db
    .select({ id: eventLogs.id })
    .from(eventLogs)
    .where(
      sql`${eventLogs.eventType} in ('storage.record.created', 'storage.record.updated', 'storage.record.deleted')`
    );

  return { records: records.length, audit: audit.length, events: Math.max(events.length, storageEvents.length) };
}

async function expectStorageSideEffectCounts(
  databaseService: DatabaseService,
  expectedRecords: number,
  expectedAudit: number,
  expectedEvents: number
): Promise<void> {
  const counts = await readStorageSideEffectCounts(databaseService);
  expect(counts).toEqual({ records: expectedRecords, audit: expectedAudit, events: expectedEvents });
}

async function readAuditAndEventLogs(databaseService: DatabaseService): Promise<{ audit: unknown[]; events: unknown[] }> {
  const [audit, events] = await Promise.all([
    databaseService.db.select().from(auditLogs).where(eq(auditLogs.targetType, "app_record")),
    databaseService.db
      .select()
      .from(eventLogs)
      .where(
        sql`${eventLogs.eventType} in ('storage.record.created', 'storage.record.updated', 'storage.record.deleted')`
      )
  ]);
  return { audit, events };
}

function unsafeLogObject(): Record<string, unknown> {
  return {
    appId: "expenses",
    authorization: "Bearer eyJabc.def.ghi",
    cookie: "meshflow_refresh=secret-cookie",
    serviceToken: "mfst_service_secret",
    password: "super-password",
    secret: "plain-secret",
    DATABASE_URL: "postgres://meshflow:meshflow@127.0.0.1:55432/meshflow",
    data: { fullPayloadField: "full-storage-value" },
    nested: {
      databaseUrl: "postgresql://meshflow:meshflow@localhost:5432/meshflow",
      text: "authorization: bearer eyJnested.token.value and mfst_nested"
    }
  };
}

function extractAction(log: unknown): string | undefined {
  return isRecord(log) && typeof log.action === "string" ? log.action : undefined;
}

function extractEventType(log: unknown): string | undefined {
  return isRecord(log) && typeof log.eventType === "string" ? log.eventType : undefined;
}

function extractCreatedAt(log: unknown): Date | undefined {
  return isRecord(log) && log.createdAt instanceof Date ? log.createdAt : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
