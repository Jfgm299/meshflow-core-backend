import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { eq, sql } from "drizzle-orm";
import * as request from "supertest";
import { DatabaseService } from "../src/database/database.service";
import { auditLogs, appVersions } from "../src/database/schema";
import { APP_VERSION_STATUS, type AppVersionStatus } from "../src/database/schema/enums";
import { AUDIT_ACTION, AUDIT_TARGET_TYPE } from "../src/modules/audit/audit.types";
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

interface RemoteRequestRecord {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

interface GatewayJsonBody {
  ok?: boolean;
  method?: string;
  url?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
  serviceToken?: string;
  token?: string;
  statusCode?: number;
  message?: string;
  error?: {
    code: string;
    message: string;
    requestId?: string;
  };
}

describeDatabase("App gateway (integration)", () => {
  let app: INestApplication | undefined;
  let databaseService: DatabaseService | undefined;
  let remoteServer: Server | undefined;
  let remoteRequests: RemoteRequestRecord[] = [];

  beforeAll(async () => {
    remoteServer = createServer((req, res) => {
      void handleRemoteRequest(req, res, remoteRequests);
    });
    await new Promise<void>((resolveServer) => remoteServer?.listen(14010, resolveServer));
  });

  beforeEach(async () => {
    remoteRequests = [];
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
      if (!remoteServer) {
        resolveServer();
        return;
      }
      remoteServer.close((error) => (error ? reject(error) : resolveServer()));
    });
    await resetDatabase();
    process.env.REGISTRY_SOURCES = "";
  });

  it("routes an installed app to the mock backend", async () => {
    app = await createTestApp();
    const admin = await prepareInstalledExpenses(app);

    await request(app.getHttpServer())
      .get("/apps/expenses/api/ping?x=1")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(200)
      .expect((response) => {
        const body = response.body as GatewayJsonBody;
        expect(body).toMatchObject({ ok: true, url: "/ping?x=1" });
      });

    expect(remoteRequests.at(-1)?.url).toBe("/ping?x=1");
  });

  it("routes an installed deprecated app version and keeps MeshFlow headers", async () => {
    app = await createTestApp();
    const admin = await prepareInstalledExpenses(app);
    await setExpensesVersionStatus(APP_VERSION_STATUS.DEPRECATED);

    await request(app.getHttpServer())
      .get("/apps/expenses/api/headers")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(200)
      .expect((response) => {
        const headers = (response.body as GatewayJsonBody).headers ?? {};
        expect(headers["x-meshflow-user-id"]).toBe(admin.user.id);
        expect(headers["x-meshflow-app-id"]).toBe("expenses");
        expect(headers["x-meshflow-app-version"]).toBe("1.0.0");
      });

    expect(remoteRequests.at(-1)?.url).toBe("/headers");
  });

  it("blocks an installed blocked app version before forwarding", async () => {
    app = await createTestApp();
    const admin = await prepareInstalledExpenses(app);
    await setExpensesVersionStatus(APP_VERSION_STATUS.BLOCKED);
    remoteRequests = [];

    await request(app.getHttpServer())
      .get("/apps/expenses/api/ping")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(403)
      .expect((response) => {
        const body = response.body as GatewayJsonBody;
        expect(body.error?.code).toBe("FORBIDDEN");
      });

    expect(remoteRequests).toHaveLength(0);
  });

  it("forwards method, body, query, and allowed content-type headers", async () => {
    app = await createTestApp();
    const admin = await prepareInstalledExpenses(app);

    await request(app.getHttpServer())
      .post("/apps/expenses/api/echo?mode=test")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .set("Content-Type", "application/json")
      .send({ amount: 42, currency: "USD" })
      .expect(200)
      .expect((response) => {
        const body = response.body as GatewayJsonBody;
        expect(body.method).toBe("POST");
        expect(body.url).toBe("/echo?mode=test");
        expect(body.body).toEqual({ amount: 42, currency: "USD" });
        expect(body.headers?.["content-type"]).toContain("application/json");
      });
  });

  it("adds MeshFlow context headers", async () => {
    app = await createTestApp();
    const admin = await prepareInstalledExpenses(app);

    await request(app.getHttpServer())
      .get("/apps/expenses/api/headers")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(200)
      .expect((response) => {
        const headers = (response.body as GatewayJsonBody).headers ?? {};
        expect(headers["x-meshflow-user-id"]).toBe(admin.user.id);
        expect(headers["x-meshflow-installation-id"]).toMatch(/^[0-9a-f-]{36}$/);
        expect(headers["x-meshflow-app-id"]).toBe("expenses");
        expect(headers["x-meshflow-request-id"]).toBeDefined();
        expect(headers["x-meshflow-app-version"]).toBe("1.0.0");
      });
  });

  it("does not forward client secrets to the remote app", async () => {
    app = await createTestApp();
    const admin = await prepareInstalledExpenses(app);

    await request(app.getHttpServer())
      .get("/apps/expenses/api/headers")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .set("Cookie", "meshflow_refresh=secret-cookie")
      .set("X-Service-Token", "mfst_clientsecret")
      .set("X-Api-Key", "api-key-secret")
      .set("X-Forwarded-For", "127.0.0.1")
      .expect(200)
      .expect((response) => {
        const headers = (response.body as GatewayJsonBody).headers ?? {};
        expect(headers.authorization).toBeUndefined();
        expect(headers.cookie).toBeUndefined();
        expect(headers["x-service-token"]).toBeUndefined();
        expect(headers["x-api-key"]).toBeUndefined();
        expect(headers["x-forwarded-for"]).toBeUndefined();
      });
  });

  it("does not leak service tokens, JWTs, cookies, or auth-like response headers", async () => {
    app = await createTestApp();
    const admin = await prepareInstalledExpenses(app);

    await request(app.getHttpServer())
      .get("/apps/expenses/api/secret")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(200)
      .expect((response) => {
        const serialized = response.text;
        expect(serialized).not.toContain("mfst_");
        expect(serialized).not.toContain("eyJ");
        expect(serialized).not.toContain("plain-secret-token");
        expect(response.headers["set-cookie"]).toBeUndefined();
        expect(response.headers.authorization).toBeUndefined();
        expect(response.headers["x-service-token"]).toBeUndefined();
      });
  });

  it("rejects unauthenticated users with 401", async () => {
    app = await createTestApp();

    await request(app.getHttpServer()).get("/apps/expenses/api/ping").expect(401);
  });

  it("blocks synced but not installed apps", async () => {
    app = await createTestApp();
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);

    await request(app.getHttpServer())
      .get("/apps/expenses/api/ping")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(403);
  });

  it("rejects invalid lifecycle bodies at the public boundary", async () => {
    app = await createTestApp();
    const admin = await loginAsAdmin(app);

    await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ version: 123, unexpected: true })
      .expect(400)
      .expect((response) => {
        expect(response.body).toMatchObject({ error: { code: "VALIDATION_FAILED" } });
      });
  });

  it("blocks uninstalled apps after uninstall", async () => {
    app = await createTestApp();
    const admin = await prepareInstalledExpenses(app);

    await request(app.getHttpServer())
      .delete("/my/apps/expenses")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get("/apps/expenses/api/ping")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(403);
  });

  it("blocks app installed for user A when user B calls the gateway", async () => {
    app = await createTestApp();
    const admin = await prepareInstalledExpenses(app);
    const otherUser = await createUser(app, admin.accessToken, "gateway-other@meshflow.local");
    const otherLogin = await login(app, otherUser.email, "created-user-password");

    await request(app.getHttpServer())
      .get("/apps/expenses/api/ping")
      .set("Authorization", `Bearer ${otherLogin.accessToken}`)
      .expect(403);
  });

  it("returns controlled remote 500 errors without stack or secret leakage", async () => {
    app = await createTestApp();
    const admin = await prepareInstalledExpenses(app);

    await request(app.getHttpServer())
      .get("/apps/expenses/api/remote-error")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(500)
      .expect((response) => {
        const body = response.body as GatewayJsonBody;
        expect(body.error).toMatchObject({ code: "REMOTE_APP_UNAVAILABLE", message: "Remote app returned an error" });
        const serialized = JSON.stringify(body);
        expect(serialized).not.toContain("stack");
        expect(serialized).not.toContain("mfst_");
        expect(serialized).not.toContain("serviceToken");
      });
  });

  it("returns controlled 503 when the remote app times out", async () => {
    app = await createTestApp();
    const admin = await prepareInstalledExpenses(app);

    await request(app.getHttpServer())
      .get("/apps/expenses/api/slow")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(503)
      .expect((response) => {
        const body = response.body as GatewayJsonBody;
        expect(body.error).toMatchObject({ code: "REMOTE_APP_UNAVAILABLE", message: "Remote app is unavailable" });
      });
  });

  it("preserves remote success status and JSON body", async () => {
    app = await createTestApp();
    const admin = await prepareInstalledExpenses(app);

    await request(app.getHttpServer())
      .get("/apps/expenses/api/created")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201)
      .expect((response) => {
        const body = response.body as GatewayJsonBody;
        expect(body).toEqual({ ok: true });
      });
  });

  it("handles text/plain responses safely", async () => {
    app = await createTestApp();
    const admin = await prepareInstalledExpenses(app);

    await request(app.getHttpServer())
      .get("/apps/expenses/api/text")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(200)
      .expect((response) => {
        expect(response.headers["content-type"]).toContain("text/plain");
        expect(response.text).toBe("plain gateway response");
      });
  });

  it("audits mutating gateway methods but not reads", async () => {
    app = await createTestApp();
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const admin = await prepareInstalledExpenses(app);

    await request(app.getHttpServer())
      .get("/apps/expenses/api/ping")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(200);
    let gatewayAuditLogs = await readGatewayAuditLogs(databaseService);
    expect(gatewayAuditLogs).toHaveLength(0);

    for (const method of ["post", "put", "patch", "delete"] as const) {
      await request(app.getHttpServer())
        [method]("/apps/expenses/api/echo")
        .set("Authorization", `Bearer ${admin.accessToken}`)
        .set("Cookie", "meshflow_refresh=secret-cookie")
        .set("X-Service-Token", "mfst_clientsecret")
        .send({ password: "gateway-password", secret: "gateway-secret", ok: true })
        .expect(200);
    }

    gatewayAuditLogs = await readGatewayAuditLogs(databaseService);
    expect(gatewayAuditLogs).toHaveLength(4);
    expect(gatewayAuditLogs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          actorType: "user",
          actorId: admin.user.id,
          action: AUDIT_ACTION.GATEWAY_REQUEST,
          targetType: AUDIT_TARGET_TYPE.APP_INSTALLATION,
          metadata: expect.objectContaining({ appId: "expenses", appVersion: "1.0.0", method: "POST" })
        }),
        expect.objectContaining({ metadata: expect.objectContaining({ method: "PUT" }) }),
        expect.objectContaining({ metadata: expect.objectContaining({ method: "PATCH" }) }),
        expect.objectContaining({ metadata: expect.objectContaining({ method: "DELETE" }) })
      ])
    );
    const serializedLogs = JSON.stringify(gatewayAuditLogs);
    expect(serializedLogs).not.toContain(admin.accessToken);
    expect(serializedLogs).not.toContain("mfst_");
    expect(serializedLogs).not.toContain("meshflow_refresh");
    expect(serializedLogs).not.toContain("gateway-password");
    expect(serializedLogs).not.toContain("gateway-secret");
    expect(extractCreatedAt(gatewayAuditLogs[0])).toBeInstanceOf(Date);
  });
});

async function handleRemoteRequest(
  req: IncomingMessage,
  res: ServerResponse,
  remoteRequests: RemoteRequestRecord[]
): Promise<void> {
  const body = await readIncomingBody(req);
  remoteRequests.push({ method: req.method ?? "GET", url: req.url ?? "/", headers: req.headers, body });

  if (req.url === "/health") {
    sendJson(res, 200, { status: "ok" });
    return;
  }

  if (req.url?.startsWith("/ping")) {
    sendJson(res, 200, { ok: true, url: req.url });
    return;
  }

  if (req.url?.startsWith("/echo")) {
    sendJson(res, 200, {
      method: req.method,
      url: req.url,
      headers: req.headers,
      body: parseBody(body, req.headers["content-type"])
    });
    return;
  }

  if (req.url === "/headers") {
    sendJson(res, 200, { headers: req.headers });
    return;
  }

  if (req.url === "/secret") {
    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.setHeader("set-cookie", "remote_cookie=secret");
    res.setHeader("authorization", "Bearer remote-secret");
    res.setHeader("x-service-token", "mfst_headersecret");
    res.end(JSON.stringify({ serviceToken: "mfst_bodysecret", token: "eyJabc.def.ghi", password: "plain-secret-token" }));
    return;
  }

  if (req.url === "/remote-error") {
    res.statusCode = 500;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ message: "boom", stack: "stack trace", serviceToken: "mfst_errorsecret" }));
    return;
  }

  if (req.url === "/slow") {
    setTimeout(() => sendJson(res, 200, { ok: true }), 2_500);
    return;
  }

  if (req.url === "/created") {
    sendJson(res, 201, { ok: true });
    return;
  }

  if (req.url === "/text") {
    res.statusCode = 200;
    res.setHeader("content-type", "text/plain");
    res.end("plain gateway response");
    return;
  }

  sendJson(res, 404, { message: "not found" });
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

function parseBody(body: string, contentType: string | string[] | undefined): unknown {
  const normalizedContentType = Array.isArray(contentType) ? contentType.join(",") : contentType ?? "";
  if (!normalizedContentType.includes("application/json") || body.length === 0) {
    return body;
  }

  return JSON.parse(body) as unknown;
}

function sendJson(res: ServerResponse, statusCode: number, body: Record<string, unknown>): void {
  res.statusCode = statusCode;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
}

async function createTestApp(): Promise<INestApplication> {
  process.env.REGISTRY_SOURCES = fixtureUrl("valid-registry.json");
  return createConfiguredTestApp();
}

async function prepareInstalledExpenses(app: INestApplication): Promise<AuthResponseBody> {
  const admin = await loginAsAdmin(app);
  await syncConfiguredRegistry(app, admin.accessToken);
  await installExpenses(app, admin.accessToken);
  return admin;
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

async function setExpensesVersionStatus(status: AppVersionStatus): Promise<void> {
  const databaseService = createDatabaseService();
  await databaseService.onModuleInit();
  try {
    await databaseService.db
      .update(appVersions)
      .set({ status, updatedAt: new Date() })
      .where(eq(appVersions.version, "1.0.0"));
  } finally {
    await databaseService.onModuleDestroy();
  }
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

function fixtureUrl(registryFixture: string): string {
  return pathToFileURL(resolve(process.cwd(), "test/fixtures/registry", registryFixture)).toString();
}

function createDatabaseService(): DatabaseService {
  return new DatabaseService(new ConfigService({ DATABASE_URL: process.env.DATABASE_URL }));
}

async function readGatewayAuditLogs(databaseService: DatabaseService): Promise<unknown[]> {
  return databaseService.db.select().from(auditLogs).where(eq(auditLogs.action, AUDIT_ACTION.GATEWAY_REQUEST));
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
