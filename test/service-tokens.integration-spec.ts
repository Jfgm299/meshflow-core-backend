import { createServer, type Server } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Controller, Get, Module, UseGuards } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import * as cookieParser from "cookie-parser";
import { eq, sql } from "drizzle-orm";
import * as request from "supertest";
import { AppModule } from "../src/app.module";
import { DatabaseService } from "../src/database/database.service";
import { serviceTokens } from "../src/database/schema";
import { SERVICE_TOKEN_STATUS } from "../src/database/schema/enums";
import { AppRegistryService } from "../src/modules/app-registry/app-registry.service";
import { AppPermissionsModule } from "../src/modules/app-permissions/app-permissions.module";
import {
  CurrentServiceApp,
  RequireActiveAppInstallation,
  RequireAppScopes
} from "../src/modules/service-tokens/service-token.decorators";
import { ServiceTokenGuard } from "../src/modules/service-tokens/service-token.guard";
import type { ServiceAppContext } from "../src/modules/service-tokens/service-token.types";
import { ServiceTokensModule } from "../src/modules/service-tokens/service-tokens.module";
import { ServiceTokensService } from "../src/modules/service-tokens/service-tokens.service";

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

interface ServiceAppResponseBody {
  appId: string;
  scopes: string[];
}

@Controller("internal/test/apps/:appId")
@UseGuards(ServiceTokenGuard)
class ServiceTokenTestController {
  @Get("read")
  @RequireAppScopes("storage:read")
  read(@CurrentServiceApp() serviceApp: ServiceAppContext): ServiceAppResponseBody {
    return { appId: serviceApp.appId, scopes: serviceApp.scopes };
  }

  @Get("delete")
  @RequireAppScopes("storage:delete")
  delete(@CurrentServiceApp() serviceApp: ServiceAppContext): ServiceAppResponseBody {
    return { appId: serviceApp.appId, scopes: serviceApp.scopes };
  }

  @Get("users/:userId/storage")
  @RequireAppScopes("storage:read")
  @RequireActiveAppInstallation()
  readInstalledUserStorage(@CurrentServiceApp() serviceApp: ServiceAppContext): ServiceAppResponseBody {
    return { appId: serviceApp.appId, scopes: serviceApp.scopes };
  }
}

@Module({
  imports: [AppPermissionsModule, ServiceTokensModule],
  controllers: [ServiceTokenTestController],
  providers: [ServiceTokenGuard]
})
class ServiceTokenTestModule {}

describeDatabase("Service tokens (integration)", () => {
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

  it("authorizes a valid service token for a protected internal route", async () => {
    app = await createTestApp();
    const { admin, token } = await prepareInstalledExpensesToken(app, ["storage:read"]);

    await request(app.getHttpServer())
      .get(`/internal/test/apps/expenses/users/${admin.user.id}/storage`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200)
      .expect((response) => {
        const body = response.body as ServiceAppResponseBody;
        expect(body.appId).toBe("expenses");
        expect(body.scopes).toEqual(["storage:read"]);
      });
  });

  it("rejects invalid, revoked, and expired service tokens with 401", async () => {
    app = await createTestApp();
    const { token, issued } = await prepareInstalledExpensesToken(app, ["storage:read"]);
    const serviceTokensService = app.get(ServiceTokensService);

    await request(app.getHttpServer())
      .get("/internal/test/apps/expenses/read")
      .set("Authorization", "Bearer mfst_invalid")
      .expect(401);

    await serviceTokensService.revokeToken(issued.serviceToken.id);
    await request(app.getHttpServer())
      .get("/internal/test/apps/expenses/read")
      .set("Authorization", `Bearer ${token}`)
      .expect(401);

    const expired = await serviceTokensService.issueToken({
      appId: "expenses",
      scopes: ["storage:read"],
      expiresAt: new Date(Date.now() - 1_000)
    });
    await request(app.getHttpServer())
      .get("/internal/test/apps/expenses/read")
      .set("Authorization", `Bearer ${expired.token}`)
      .expect(401);
  });

  it("rejects insufficient scopes and cross-app route contexts with 403", async () => {
    app = await createTestApp();
    const { token } = await prepareInstalledExpensesToken(app, ["storage:read"]);

    await request(app.getHttpServer())
      .get("/internal/test/apps/expenses/delete")
      .set("Authorization", `Bearer ${token}`)
      .expect(403);

    await request(app.getHttpServer())
      .get("/internal/test/apps/settings/read")
      .set("Authorization", `Bearer ${token}`)
      .expect(403);
  });

  it("denies active-installation protected contexts when no active installation exists", async () => {
    app = await createTestApp();
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);
    const serviceTokensService = app.get(ServiceTokensService);
    const issued = await serviceTokensService.issueToken({ appId: "expenses", scopes: ["storage:read"] });

    await request(app.getHttpServer())
      .get(`/internal/test/apps/expenses/users/${admin.user.id}/storage`)
      .set("Authorization", `Bearer ${issued.token}`)
      .expect(403);
  });

  it("stores only the service token hash and never persists plaintext", async () => {
    app = await createTestApp();
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const { token, issued } = await prepareInstalledExpensesToken(app, ["storage:read", "storage:write"]);

    expect(token).toMatch(/^mfst_/);
    expect(issued.serviceToken.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(issued.serviceToken.tokenHash).not.toBe(token);

    const [storedToken] = await databaseService.db
      .select({ tokenHash: serviceTokens.tokenHash, scopes: serviceTokens.scopes })
      .from(serviceTokens)
      .where(eq(serviceTokens.id, issued.serviceToken.id));

    expect(storedToken?.tokenHash).toBe(issued.serviceToken.tokenHash);
    expect(JSON.stringify(storedToken)).not.toContain(token);
  });

  it("rejects issuance scopes that exceed declared app permissions", async () => {
    app = await createTestApp();
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);
    const serviceTokensService = app.get(ServiceTokensService);

    await expect(
      serviceTokensService.issueToken({ appId: "expenses", scopes: ["storage:read", "storage:delete"] })
    ).rejects.toThrow("Scopes are not declared by app permissions");
  });

  it("does not expose service tokens from frontend or user-facing endpoints", async () => {
    app = await createTestApp();
    const { admin, token } = await prepareInstalledExpensesToken(app, ["storage:read"]);

    await expectNoServiceTokenLeak(
      request(app.getHttpServer()).get("/my/apps").set("Authorization", `Bearer ${admin.accessToken}`),
      token
    );
    await expectNoServiceTokenLeak(
      request(app.getHttpServer()).get("/app-store/apps").set("Authorization", `Bearer ${admin.accessToken}`),
      token
    );
    await expectNoServiceTokenLeak(
      request(app.getHttpServer())
        .post("/my/apps/expenses/install")
        .set("Authorization", `Bearer ${admin.accessToken}`),
      token
    );

    await syncRegistryFixture(app, "expenses-v2-registry.json");
    await expectNoServiceTokenLeak(
      request(app.getHttpServer())
        .post("/my/apps/expenses/update")
        .set("Authorization", `Bearer ${admin.accessToken}`),
      token
    );
    await expectNoServiceTokenLeak(
      request(app.getHttpServer()).delete("/my/apps/expenses").set("Authorization", `Bearer ${admin.accessToken}`),
      token
    );
  });

  it("revokes app service tokens when uninstall removes the last active installation", async () => {
    app = await createTestApp();
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const { admin, token, issued } = await prepareInstalledExpensesToken(app, ["storage:read"]);

    await request(app.getHttpServer())
      .delete("/my/apps/expenses")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(200);

    const [storedToken] = await databaseService.db
      .select({ status: serviceTokens.status, revokedAt: serviceTokens.revokedAt })
      .from(serviceTokens)
      .where(eq(serviceTokens.id, issued.serviceToken.id));
    expect(storedToken?.status).toBe(SERVICE_TOKEN_STATUS.REVOKED);
    expect(storedToken?.revokedAt).toBeInstanceOf(Date);

    await request(app.getHttpServer())
      .get("/internal/test/apps/expenses/read")
      .set("Authorization", `Bearer ${token}`)
      .expect(401);
  });

  it("does not revoke shared app service tokens when another active installation remains", async () => {
    app = await createTestApp();
    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
    const admin = await loginAsAdmin(app);
    await syncConfiguredRegistry(app, admin.accessToken);
    const otherUser = await createUser(app, admin.accessToken, "service-token-other@meshflow.local");
    const otherLogin = await login(app, otherUser.email, "created-user-password");

    await installExpenses(app, admin.accessToken);
    await installExpenses(app, otherLogin.accessToken);
    const serviceTokensService = app.get(ServiceTokensService);
    const issued = await serviceTokensService.issueToken({ appId: "expenses", scopes: ["storage:read"] });

    await request(app.getHttpServer())
      .delete("/my/apps/expenses")
      .set("Authorization", `Bearer ${admin.accessToken}`)
      .expect(200);

    const [storedToken] = await databaseService.db
      .select({ status: serviceTokens.status, revokedAt: serviceTokens.revokedAt })
      .from(serviceTokens)
      .where(eq(serviceTokens.id, issued.serviceToken.id));
    expect(storedToken?.status).toBe(SERVICE_TOKEN_STATUS.ACTIVE);
    expect(storedToken?.revokedAt).toBeNull();

    await request(app.getHttpServer())
      .get(`/internal/test/apps/expenses/users/${otherUser.id}/storage`)
      .set("Authorization", `Bearer ${issued.token}`)
      .expect(200);
  });
});

async function createTestApp(): Promise<INestApplication> {
  process.env.REGISTRY_SOURCES = fixtureUrl("valid-registry.json");
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule, ServiceTokenTestModule]
  }).compile();
  const app = moduleRef.createNestApplication();
  app.use(cookieParser());
  await app.init();
  return app;
}

async function prepareInstalledExpensesToken(
  app: INestApplication,
  scopes: string[]
): Promise<{
  admin: AuthResponseBody;
  token: string;
  issued: Awaited<ReturnType<ServiceTokensService["issueToken"]>>;
}> {
  const admin = await loginAsAdmin(app);
  await syncConfiguredRegistry(app, admin.accessToken);
  await installExpenses(app, admin.accessToken);
  const serviceTokensService = app.get(ServiceTokensService);
  const issued = await serviceTokensService.issueToken({ appId: "expenses", scopes });
  return { admin, token: issued.token, issued };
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

async function installExpenses(app: INestApplication, accessToken: string): Promise<void> {
  await request(app.getHttpServer())
    .post("/my/apps/expenses/install")
    .set("Authorization", `Bearer ${accessToken}`)
    .expect(201);
}

async function expectNoServiceTokenLeak(
  pendingRequest: request.Test,
  plaintextToken: string
): Promise<void> {
  const response = await pendingRequest;
  const serializedBody = JSON.stringify(response.body);
  expect(serializedBody).not.toContain(plaintextToken);
  expect(serializedBody).not.toContain("mfst_");
  expect(serializedBody).not.toMatch(/serviceToken/i);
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
