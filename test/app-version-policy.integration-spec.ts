import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { and, eq, sql } from "drizzle-orm";
import * as request from "supertest";
import { DatabaseService } from "../src/database/database.service";
import { appDefinitions, appInstallations, appVersions } from "../src/database/schema";
import { APP_INSTALLATION_STATUS, APP_VERSION_STATUS } from "../src/database/schema/enums";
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

interface LifecycleResponseBody {
  installation: InstalledAppResponseBody;
}

interface InstalledAppResponseBody {
  installationId: string;
  appId: string;
  status: string;
  version: string;
  updateAvailable: boolean;
  latestVersion: string;
}

interface CatalogVersionResponse {
  version: string;
  status: string;
}

interface CatalogAppResponse {
  appId: string;
  versions: CatalogVersionResponse[];
}

interface GatewayJsonBody {
  headers?: Record<string, string | string[] | undefined>;
}

interface RemoteRequestRecord {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

describeDatabase("App version policy latest-only flow (integration)", () => {
  let app: INestApplication | undefined;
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
    if (app) {
      await app.close();
      app = undefined;
    }
    await resetDatabase();
    process.env.REGISTRY_SOURCES = "";
  });

  afterAll(async () => {
    await new Promise<void>((resolveServer, reject) => {
      if (!remoteServer) {
        resolveServer();
        return;
      }

      remoteServer.close((error) => (error ? reject(error) : resolveServer()));
    });
  });

  it("syncs, installs, startup-updates to latest, deprecates old version, and forwards gateway with latest version", async () => {
    app = await createTestApp("valid-registry.json");
    const admin = await loginAsAdmin(app);

    await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201)
      .expect((response) => {
        const body = response.body as LifecycleResponseBody;
        expect(body.installation.appId).toBe("expenses");
        expect(body.installation.status).toBe(APP_INSTALLATION_STATUS.INSTALLED);
        expect(body.installation.version).toBe("1.0.0");
      });

    await app.close();
    app = await createTestApp("expenses-v2-registry.json");
    const restartedAdmin = await loginAsAdmin(app);

    await expectInstalledVersion(restartedAdmin.user.id, "expenses", "1.1.0");
    await expectAppVersionStatuses("expenses", [
      { version: "1.0.0", status: APP_VERSION_STATUS.DEPRECATED },
      { version: "1.1.0", status: APP_VERSION_STATUS.AVAILABLE }
    ]);

    await request(app.getHttpServer())
      .get("/app-store/apps")
      .set("Authorization", `Bearer ${restartedAdmin.accessToken}`)
      .expect(200)
      .expect((response) => {
        const apps = response.body as CatalogAppResponse[];
        const expenses = apps.find((candidate) => candidate.appId === "expenses");
        expect(expenses?.versions).toEqual([
          expect.objectContaining({ version: "1.1.0", status: APP_VERSION_STATUS.AVAILABLE })
        ]);
      });

    await request(app.getHttpServer())
      .get("/apps/expenses/api/headers")
      .set("Authorization", `Bearer ${restartedAdmin.accessToken}`)
      .expect(200)
      .expect((response) => {
        const headers = (response.body as GatewayJsonBody).headers ?? {};
        expect(headers["x-meshflow-app-version"]).toBe("1.1.0");
      });

    expect(remoteRequests.at(-1)?.url).toBe("/headers");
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

  if (req.url === "/headers") {
    sendJson(res, 200, { headers: req.headers });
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

function sendJson(res: ServerResponse, statusCode: number, body: Record<string, unknown>): void {
  res.statusCode = statusCode;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
}

async function createTestApp(registryFixture: string): Promise<INestApplication> {
  process.env.REGISTRY_SOURCES = fixtureUrl(registryFixture);
  return createConfiguredTestApp();
}

async function loginAsAdmin(app: INestApplication): Promise<AuthResponseBody> {
  const loginResponse = await request(app.getHttpServer())
    .post("/auth/login")
    .send({ email: process.env.ADMIN_EMAIL ?? "", password: process.env.ADMIN_PASSWORD ?? "" })
    .expect(201);
  return loginResponse.body as AuthResponseBody;
}

async function expectInstalledVersion(userId: string, appId: string, version: string): Promise<void> {
  const databaseService = createDatabaseService();
  await databaseService.onModuleInit();
  try {
    const [installedApp] = await databaseService.db
      .select({ version: appVersions.version })
      .from(appInstallations)
      .innerJoin(appDefinitions, eq(appInstallations.appDefinitionId, appDefinitions.id))
      .innerJoin(appVersions, eq(appInstallations.appVersionId, appVersions.id))
      .where(
        and(
          eq(appInstallations.userId, userId),
          eq(appDefinitions.appId, appId),
          eq(appInstallations.status, APP_INSTALLATION_STATUS.INSTALLED)
        )
      );

    expect(installedApp?.version).toBe(version);
  } finally {
    await databaseService.onModuleDestroy();
  }
}

async function expectAppVersionStatuses(
  appId: string,
  expectedVersions: { version: string; status: string }[]
): Promise<void> {
  const databaseService = createDatabaseService();
  await databaseService.onModuleInit();
  try {
    const rows = await databaseService.db
      .select({ version: appVersions.version, status: appVersions.status })
      .from(appVersions)
      .innerJoin(appDefinitions, eq(appVersions.appDefinitionId, appDefinitions.id))
      .where(eq(appDefinitions.appId, appId))
      .orderBy(appVersions.version);

    expect(rows).toEqual(expectedVersions);
  } finally {
    await databaseService.onModuleDestroy();
  }
}

function fixtureUrl(registryFixture: string): string {
  return pathToFileURL(resolve(process.cwd(), "test/fixtures/registry", registryFixture)).toString();
}

function createDatabaseService(): DatabaseService {
  return new DatabaseService(new ConfigService({ DATABASE_URL: process.env.DATABASE_URL }));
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
