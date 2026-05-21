import { createServer, type Server } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { and, eq, sql } from "drizzle-orm";
import * as request from "supertest";
import { AppModule } from "../src/app.module";
import { setupApplication } from "../src/app.setup";
import { DatabaseService } from "../src/database/database.service";
import { appDefinitions, appInstallations, appVersions, auditLogs } from "../src/database/schema";
import { APP_INSTALLATION_STATUS, APP_TYPE, APP_VERSION_STATUS } from "../src/database/schema/enums";
import { AppInstallationsService } from "../src/modules/app-installations/app-installations.service";
import { AUDIT_ACTION, AUDIT_TARGET_TYPE } from "../src/modules/audit/audit.types";
import { AppRegistryService } from "../src/modules/app-registry/app-registry.service";
import { CORE_APP_ID } from "../src/modules/core-apps/core-app.constants";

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
  installationId: string;
  appId: string;
  status: string;
  version: string;
  updateAvailable: boolean;
  latestVersion: string;
}

interface LifecycleResponseBody {
  installation: InstalledAppResponseBody;
}

interface UpdateResponseBody extends LifecycleResponseBody {
  permissionDiff: {
    added: string[];
    removed: string[];
    unchanged: string[];
  };
}

describeDatabase("App installation lifecycle (integration)", () => {
  let app: INestApplication | undefined;
  let databaseService: DatabaseService | undefined;
  let healthServer: Server | undefined;
  let healthStatus = 200;

  beforeAll(async () => {
    healthServer = createServer((_req, res) => {
      res.statusCode = healthStatus;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ status: healthStatus === 200 ? "ok" : "down" }));
    });
    await new Promise<void>((resolveServer) => healthServer?.listen(14010, resolveServer));
  });

  beforeEach(async () => {
    healthStatus = 200;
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

  it("installs the latest available expenses version with checksum verification", async () => {
    app = await createTestApp("valid-registry.json");
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);
    await syncRegistryFixture(app, "expenses-v2-registry.json");

    await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201)
      .expect((response) => {
        const body = response.body as LifecycleResponseBody;
        expect(body.installation.appId).toBe("expenses");
        expect(body.installation.version).toBe("1.1.0");
        expect(body.installation.status).toBe(APP_INSTALLATION_STATUS.INSTALLED);
      });

    const logs = await databaseService.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, AUDIT_ACTION.APP_INSTALL));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorType: "user",
      actorId: admin.user.id,
      action: AUDIT_ACTION.APP_INSTALL,
      targetType: AUDIT_TARGET_TYPE.APP_INSTALLATION,
      metadata: { appId: "expenses", version: "1.1.0", reactivated: false }
    });
    expect(logs[0]?.targetId).toMatch(/^[0-9a-f-]{36}$/);
    expect(logs[0]?.createdAt).toBeInstanceOf(Date);
  });

  it("lists only current user's apps and reports update availability", async () => {
    app = await createTestApp("valid-registry.json");
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);
    const otherUser = await createUser(app, admin.accessToken, "other-user@meshflow.local");

    await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201);

    await syncRegistryFixture(app, "expenses-v2-registry.json");

    await request(app.getHttpServer())
      .get("/my/apps")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(200)
      .expect((response) => {
        const apps = response.body as InstalledAppResponseBody[];
        const expenses = apps.find((installedApp) => installedApp.appId === "expenses");
        expect(expenses?.version).toBe("1.0.0");
        expect(expenses?.updateAvailable).toBe(true);
        expect(expenses?.latestVersion).toBe("1.1.0");
      });

    const otherLogin = await login(app, otherUser.email, "created-user-password");
    await request(app.getHttpServer())
      .get("/my/apps")
      .set("Authorization", `Bearer ${otherLogin.accessToken}`)
      .expect(200)
      .expect((response) => {
        const apps = response.body as InstalledAppResponseBody[];
        expect(apps.map((installedApp) => installedApp.appId)).not.toContain("expenses");
        expect(apps.map((installedApp) => installedApp.appId)).toEqual(
          expect.arrayContaining([CORE_APP_ID.APP_STORE, CORE_APP_ID.SETTINGS])
        );
      });
  });

  it("rejects duplicate active installs", async () => {
    app = await createTestApp("valid-registry.json");
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);

    await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201);

    await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(409);
  });

  it("uninstalls non-core apps by preserving data and writing audit log", async () => {
    app = await createTestApp("valid-registry.json");
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);

    const installResponse = await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201);
    const installBody = installResponse.body as LifecycleResponseBody;

    await request(app.getHttpServer())
      .delete("/my/apps/expenses")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(200)
      .expect((response) => {
        const body = response.body as LifecycleResponseBody;
        expect(body.installation.status).toBe(APP_INSTALLATION_STATUS.UNINSTALLED);
      });

    const [installation] = await databaseService.db
      .select()
      .from(appInstallations)
      .where(eq(appInstallations.id, installBody.installation.installationId));
    expect(installation?.status).toBe(APP_INSTALLATION_STATUS.UNINSTALLED);
    expect(installation?.uninstalledAt).toBeInstanceOf(Date);

    const logs = await databaseService.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, AUDIT_ACTION.APP_UNINSTALL));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorType: "user",
      actorId: admin.user.id,
      action: AUDIT_ACTION.APP_UNINSTALL,
      targetType: AUDIT_TARGET_TYPE.APP_INSTALLATION,
      targetId: installBody.installation.installationId,
      metadata: {
        appId: "expenses",
        version: "1.0.0",
        dataPreserved: true,
        serviceTokensRevoked: false
      }
    });
    expect(logs[0]?.createdAt).toBeInstanceOf(Date);
  });

  it("rejects uninstalling core apps and leaves the row installed", async () => {
    app = await createTestApp("valid-registry.json");
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const admin = await loginAsAdmin(app);

    await request(app.getHttpServer())
      .delete(`/my/apps/${CORE_APP_ID.APP_STORE}`)
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(403);

    const [coreInstallation] = await databaseService.db
      .select({ status: appInstallations.status })
      .from(appInstallations)
      .innerJoin(appDefinitions, eq(appInstallations.appDefinitionId, appDefinitions.id))
      .where(
        and(
          eq(appInstallations.userId, admin.user.id),
          eq(appDefinitions.appId, CORE_APP_ID.APP_STORE)
        )
      );
    expect(coreInstallation?.status).toBe(APP_INSTALLATION_STATUS.INSTALLED);
  });

  it("rejects unhealthy remote apps without creating an active installation", async () => {
    healthStatus = 503;
    app = await createTestApp("valid-registry.json");
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);

    await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(503);

    await expectNoActiveExpensesInstallation(databaseService, admin.user.id);
  });

  it("updates to a newer version and audits permission diff", async () => {
    app = await createTestApp("valid-registry.json");
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);

    await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201);

    await syncRegistryFixture(app, "expenses-v2-registry.json");

    await request(app.getHttpServer())
      .post("/my/apps/expenses/update")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201)
      .expect((response) => {
        const body = response.body as UpdateResponseBody;
        expect(body.installation.version).toBe("1.1.0");
        expect(body.permissionDiff.added).toEqual(["storage:delete"]);
        expect(body.permissionDiff.removed).toEqual([]);
      });

    const logs = await databaseService.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, AUDIT_ACTION.APP_UPDATE));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorType: "user",
      actorId: admin.user.id,
      action: AUDIT_ACTION.APP_UPDATE,
      targetType: AUDIT_TARGET_TYPE.APP_INSTALLATION
    });
    expect(logs[0]?.metadata).toMatchObject({
      fromVersion: "1.0.0",
      toVersion: "1.1.0",
      permissionDiff: { added: ["storage:delete"] }
    });
  });

  it("force-updates active installations to latest and reports skipped cases", async () => {
    app = await createTestApp("valid-registry.json");
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);

    await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201);

    const uninstalledUser = await createUser(app, admin.accessToken, "force-update-uninstalled@meshflow.local");
    const uninstalledLogin = await login(app, uninstalledUser.email, "created-user-password");
    await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${uninstalledLogin.accessToken}`)
      .expect(201);
    await request(app.getHttpServer())
      .delete("/my/apps/expenses")
      .set("Authorization", `Bearer ${uninstalledLogin.accessToken}`)
      .expect(200);

    await syncRegistryFixture(app, "expenses-v2-registry.json");

    const latestUser = await createUser(app, admin.accessToken, "force-update-latest@meshflow.local");
    const latestLogin = await login(app, latestUser.email, "created-user-password");
    await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${latestLogin.accessToken}`)
      .expect(201);

    const noLatestUser = await createUser(app, admin.accessToken, "force-update-no-latest@meshflow.local");
    const noLatestInstallationId = await createNoLatestInstalledApp(databaseService, noLatestUser.id);

    const activeInstallationsBefore = await databaseService.db
      .select({ id: appInstallations.id })
      .from(appInstallations)
      .where(eq(appInstallations.status, APP_INSTALLATION_STATUS.INSTALLED));

    const appInstallationsService = app.get(AppInstallationsService);
    const result = await appInstallationsService.updateAllInstalledToLatest();

    expect(result).toMatchObject({
      scanned: activeInstallationsBefore.length,
      updated: 1,
      skippedNoLatest: 1,
      failed: 0,
      failures: []
    });
    expect(result.skippedLatest).toBe(result.scanned - result.updated - result.skippedNoLatest);

    await expectInstalledVersion(databaseService, admin.user.id, "expenses", "1.1.0");
    await expectInstalledVersion(databaseService, latestUser.id, "expenses", "1.1.0");
    await expectNoActiveExpensesInstallation(databaseService, uninstalledUser.id);

    const [noLatestInstallation] = await databaseService.db
      .select({ appVersionId: appInstallations.appVersionId })
      .from(appInstallations)
      .where(eq(appInstallations.id, noLatestInstallationId));
    expect(noLatestInstallation?.appVersionId).toBeDefined();

    const updateLogs = await databaseService.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, AUDIT_ACTION.APP_UPDATE));
    expect(updateLogs).toHaveLength(1);
    expect(updateLogs[0]).toMatchObject({
      actorType: "system",
      actorId: "system",
      action: AUDIT_ACTION.APP_UPDATE,
      targetType: AUDIT_TARGET_TYPE.APP_INSTALLATION,
      metadata: {
        appId: "expenses",
        fromVersion: "1.0.0",
        toVersion: "1.1.0"
      }
    });
  });

  it("rejects explicit version selection for latest-only lifecycle endpoints", async () => {
    app = await createTestApp("valid-registry.json");
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);

    await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ version: "1.0.0" })
      .expect(400);

    await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201);

    await request(app.getHttpServer())
      .post("/my/apps/expenses/update")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ version: "1.0.0" })
      .expect(400);

    await request(app.getHttpServer())
      .post("/my/apps/expenses/reinstall")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .send({ version: "1.0.0" })
      .expect(400);
  });

  it("reinstalls an active app by revalidating package, healthcheck, and lifecycle audit", async () => {
    app = await createTestApp("valid-registry.json");
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);

    const installResponse = await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201);
    const installBody = installResponse.body as LifecycleResponseBody;

    await request(app.getHttpServer())
      .post("/my/apps/expenses/reinstall")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201)
      .expect((response) => {
        const body = response.body as LifecycleResponseBody;
        expect(body.installation.installationId).toBe(installBody.installation.installationId);
        expect(body.installation.appId).toBe("expenses");
        expect(body.installation.version).toBe("1.0.0");
        expect(body.installation.status).toBe(APP_INSTALLATION_STATUS.INSTALLED);
      });

    const logs = await databaseService.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, AUDIT_ACTION.APP_REINSTALL));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorType: "user",
      actorId: admin.user.id,
      action: AUDIT_ACTION.APP_REINSTALL,
      targetType: AUDIT_TARGET_TYPE.APP_INSTALLATION,
      targetId: installBody.installation.installationId,
      metadata: {
        appId: "expenses",
        fromVersion: "1.0.0",
        toVersion: "1.0.0",
        dataPreserved: true
      }
    });
  });

  it("reinstalls an older active app by moving it to latest", async () => {
    app = await createTestApp("valid-registry.json");
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);

    const installResponse = await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201);
    const installBody = installResponse.body as LifecycleResponseBody;

    await syncRegistryFixture(app, "expenses-v2-registry.json");

    await request(app.getHttpServer())
      .post("/my/apps/expenses/reinstall")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201)
      .expect((response) => {
        const body = response.body as LifecycleResponseBody;
        expect(body.installation.installationId).toBe(installBody.installation.installationId);
        expect(body.installation.version).toBe("1.1.0");
        expect(body.installation.latestVersion).toBe("1.1.0");
        expect(body.installation.updateAvailable).toBe(false);
      });

    const logs = await databaseService.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, AUDIT_ACTION.APP_REINSTALL));
    expect(logs).toHaveLength(1);
    expect(logs[0]?.metadata).toMatchObject({
      appId: "expenses",
      fromVersion: "1.0.0",
      toVersion: "1.1.0",
      dataPreserved: true
    });
  });

  it("rejects reinstalling apps that are not actively installed", async () => {
    app = await createTestApp("valid-registry.json");
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);

    await request(app.getHttpServer())
      .post("/my/apps/expenses/reinstall")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(404);
  });

  it("returns conflict when no update is available", async () => {
    app = await createTestApp("valid-registry.json");
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);

    await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(201);

    await request(app.getHttpServer())
      .post("/my/apps/expenses/update")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(409);
  });

  it("rejects checksum failures without creating an active installation", async () => {
    app = await createTestApp("expenses-bad-checksum-registry.json");
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);

    await request(app.getHttpServer())
      .post("/my/apps/expenses/install")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(400);

    await expectNoActiveExpensesInstallation(databaseService, admin.user.id);
  });

  it("requires authentication for lifecycle endpoints", async () => {
    app = await createTestApp("valid-registry.json");

    await request(app.getHttpServer()).get("/my/apps").expect(401);
    await request(app.getHttpServer()).post("/my/apps/expenses/install").expect(401);
    await request(app.getHttpServer()).post("/my/apps/expenses/update").expect(401);
    await request(app.getHttpServer()).post("/my/apps/expenses/reinstall").expect(401);
    await request(app.getHttpServer()).delete("/my/apps/expenses").expect(401);
  });
});

async function createTestApp(registryFixture: string): Promise<INestApplication> {
  process.env.REGISTRY_SOURCES = fixtureUrl(registryFixture);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  setupApplication(app);
  await app.init();
  return app;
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

async function syncRegistryFixture(app: INestApplication, registryFixture: string): Promise<void> {
  const registryService = app.get(AppRegistryService);
  const result = await registryService.syncSources([fixtureUrl(registryFixture)]);
  expect(result.failedApps).toEqual([]);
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

async function expectNoActiveExpensesInstallation(
  databaseService: DatabaseService,
  userId: string
): Promise<void> {
  const rows = await databaseService.db
    .select({ installationId: appInstallations.id })
    .from(appInstallations)
    .innerJoin(appDefinitions, eq(appInstallations.appDefinitionId, appDefinitions.id))
    .where(
      and(
        eq(appInstallations.userId, userId),
        eq(appDefinitions.appId, "expenses"),
        eq(appInstallations.status, APP_INSTALLATION_STATUS.INSTALLED)
      )
    );
  expect(rows).toHaveLength(0);
}

async function expectInstalledVersion(
  databaseService: DatabaseService,
  userId: string,
  appId: string,
  version: string
): Promise<void> {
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
}

async function createNoLatestInstalledApp(databaseService: DatabaseService, userId: string): Promise<string> {
  const [definition] = await databaseService.db
    .insert(appDefinitions)
    .values({
      appId: "no-latest-app",
      name: "No Latest App",
      publisher: "meshflow-test",
      type: APP_TYPE.REMOTE_SERVICE,
      isCore: false
    })
    .returning({ id: appDefinitions.id });

  if (!definition) {
    throw new Error("Failed to create no-latest app definition");
  }

  const [version] = await databaseService.db
    .insert(appVersions)
    .values({
      appDefinitionId: definition.id,
      version: "1.0.0",
      coreCompatibility: ">=1.0.0",
      manifestUrl: "internal://no-latest-app/manifest.json",
      baseUrl: "internal://no-latest-app",
      healthPath: "/health",
      openapiPath: "/docs-json",
      manifestJson: {
        schemaVersion: "1.0",
        id: "no-latest-app",
        name: "No Latest App",
        version: "1.0.0",
        type: APP_TYPE.REMOTE_SERVICE
      },
      status: APP_VERSION_STATUS.DEPRECATED
    })
    .returning({ id: appVersions.id });

  if (!version) {
    throw new Error("Failed to create no-latest app version");
  }

  const [installation] = await databaseService.db
    .insert(appInstallations)
    .values({
      userId,
      appDefinitionId: definition.id,
      appVersionId: version.id,
      status: APP_INSTALLATION_STATUS.INSTALLED
    })
    .returning({ id: appInstallations.id });

  if (!installation) {
    throw new Error("Failed to create no-latest app installation");
  }

  return installation.id;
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
