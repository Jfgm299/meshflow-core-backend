import type { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { sql } from "drizzle-orm";
import * as request from "supertest";
import { DatabaseService } from "../src/database/database.service";
import { appDefinitions, appInstallations, userSessions } from "../src/database/schema";
import { AUTH_COOKIE } from "../src/modules/auth/auth.constants";
import { CORE_APP_ID } from "../src/modules/core-apps/core-app.constants";
import { createTestApp } from "./create-test-app";

const RUN_DATABASE_INTEGRATION_TESTS = process.env.RUN_DATABASE_INTEGRATION_TESTS === "true";

const describeDatabase = RUN_DATABASE_INTEGRATION_TESTS ? describe : describe.skip;

interface AuthResponseBody {
  accessToken: string;
  user: {
    id: string;
    email: string;
    roles: string[];
  };
}

describeDatabase("Auth flow (integration)", () => {
  let app: INestApplication;
  let databaseService: DatabaseService;

  beforeAll(async () => {
    await resetDatabase();

    app = await createTestApp();

    databaseService = createDatabaseService();
    await databaseService.onModuleInit();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (databaseService) {
      await databaseService.onModuleDestroy();
    }
    await resetDatabase();
  });

  it("logs in, refreshes, reads current user, creates users as admin, and revokes refresh on logout", async () => {
    const loginResponse = await request(app.getHttpServer())
      .post("/auth/login")
      .send({
        email: process.env.ADMIN_EMAIL,
        password: process.env.ADMIN_PASSWORD
      })
      .expect(201);

    const loginBody = loginResponse.body as AuthResponseBody;
    const refreshCookie = extractRefreshCookie(loginResponse.headers["set-cookie"]);

    expect(loginBody.accessToken).toEqual(expect.any(String));
    expect(loginBody.user.roles).toEqual(expect.arrayContaining(["admin", "user"]));
    expect(refreshCookie).toContain("HttpOnly");

    const refreshToken = extractRefreshTokenValue(refreshCookie);
    const persistedSessions = await databaseService.db.select().from(userSessions);
    expect(persistedSessions).toHaveLength(1);
    expect(persistedSessions[0]?.refreshTokenHash).not.toBe(refreshToken);

    await request(app.getHttpServer())
      .get("/auth/me")
      .set("Authorization", `Bearer ${loginBody.accessToken}`)
      .expect(200)
      .expect((response) => {
        const body = response.body as AuthResponseBody["user"];
        expect(body.email).toBe(process.env.ADMIN_EMAIL);
      });

    await expectInstalledCoreApps(databaseService, loginBody.user.id);

    await request(app.getHttpServer())
      .get("/settings/me")
      .set("Authorization", `Bearer ${loginBody.accessToken}`)
      .expect(200)
      .expect({ preferredLanguage: "es" });

    await request(app.getHttpServer())
      .patch("/settings/me")
      .set("Authorization", `Bearer ${loginBody.accessToken}`)
      .send({ preferredLanguage: "en" })
      .expect(200)
      .expect({ preferredLanguage: "en" });

    await request(app.getHttpServer())
      .post("/users")
      .set("Authorization", `Bearer ${loginBody.accessToken}`)
      .send({
        email: "created-user@meshflow.local",
        password: "created-user-password",
        displayName: "Created User"
      })
      .expect(201)
      .expect((response) => {
        const body = response.body as AuthResponseBody["user"];
        expect(body.email).toBe("created-user@meshflow.local");
        expect(body.roles).toEqual(["user"]);
      });

    const createdUserLoginResponse = await request(app.getHttpServer())
      .post("/auth/login")
      .send({
        email: "created-user@meshflow.local",
        password: "created-user-password"
      })
      .expect(201);

    const createdUserLoginBody = createdUserLoginResponse.body as AuthResponseBody;

    await expectInstalledCoreApps(databaseService, createdUserLoginBody.user.id);

    await request(app.getHttpServer())
      .post("/users")
      .set("Authorization", `Bearer ${createdUserLoginBody.accessToken}`)
      .send({
        email: "forbidden-user@meshflow.local",
        password: "forbidden-password"
      })
      .expect(403)
      .expect((response) => {
        expect(response.body).toMatchObject({ error: { code: "FORBIDDEN" } });
      });

    await request(app.getHttpServer())
      .post("/users")
      .set("Authorization", `Bearer ${loginBody.accessToken}`)
      .send({ email: "invalid-user@meshflow.local", password: "created-user-password", role: "admin" })
      .expect(400)
      .expect((response) => {
        expect(response.body).toMatchObject({ error: { code: "VALIDATION_FAILED" } });
      });

    await request(app.getHttpServer())
      .patch("/settings/me")
      .set("Authorization", `Bearer ${loginBody.accessToken}`)
      .send({ preferredLanguage: "", unexpected: true })
      .expect(400)
      .expect((response) => {
        expect(response.body).toMatchObject({ error: { code: "VALIDATION_FAILED" } });
      });

    const refreshResponse = await request(app.getHttpServer())
      .post("/auth/refresh")
      .set("Cookie", refreshCookie)
      .expect(201);

    const refreshBody = refreshResponse.body as AuthResponseBody;
    expect(refreshBody.accessToken).toEqual(expect.any(String));

    await request(app.getHttpServer()).post("/auth/logout").set("Cookie", refreshCookie).expect(201);

    await request(app.getHttpServer()).post("/auth/refresh").set("Cookie", refreshCookie).expect(401);
  });

  it("registers a public non-admin user with core apps and session credentials", async () => {
    const registerResponse = await request(app.getHttpServer())
      .post("/auth/register")
      .send({
        email: "registered-user@meshflow.local",
        password: "registered-user-password",
        displayName: "Registered User"
      })
      .expect(201);

    const registerBody = registerResponse.body as AuthResponseBody;
    const refreshCookie = extractRefreshCookie(registerResponse.headers["set-cookie"]);

    expect(registerBody.accessToken).toEqual(expect.any(String));
    expect(registerBody.user.email).toBe("registered-user@meshflow.local");
    expect(registerBody.user.roles).toEqual(["user"]);
    expect(registerBody.user.roles).not.toContain("admin");
    expect(refreshCookie).toContain("HttpOnly");

    await request(app.getHttpServer())
      .get("/auth/me")
      .set("Authorization", `Bearer ${registerBody.accessToken}`)
      .expect(200)
      .expect((response) => {
        const body = response.body as AuthResponseBody["user"];
        expect(body.email).toBe("registered-user@meshflow.local");
        expect(body.roles).toEqual(["user"]);
      });

    await expectInstalledCoreApps(databaseService, registerBody.user.id);

    await request(app.getHttpServer())
      .post("/auth/register")
      .send({
        email: "registered-user@meshflow.local",
        password: "another-password"
      })
      .expect(409)
      .expect((response) => {
        expect(response.body).toMatchObject({ error: { code: "CONFLICT" } });
      });

    await request(app.getHttpServer())
      .post("/auth/register")
      .send({
        email: "wannabe-admin@meshflow.local",
        password: "registered-user-password",
        role: "admin"
      })
      .expect(400)
      .expect((response) => {
        expect(response.body).toMatchObject({ error: { code: "VALIDATION_FAILED" } });
      });
  });

  it("rejects protected endpoints without authentication", async () => {
    await expectMeshFlowError(request(app.getHttpServer()).get("/auth/me"), 401, "UNAUTHENTICATED");
    await expectMeshFlowError(request(app.getHttpServer()).post("/users").send({}), 401, "UNAUTHENTICATED");
    await expectMeshFlowError(request(app.getHttpServer()).get("/settings/me"), 401, "UNAUTHENTICATED");
  });
});

async function expectMeshFlowError(
  requestPromise: request.Test,
  statusCode: number,
  code: string
): Promise<void> {
  await requestPromise.expect(statusCode).expect((response) => {
    expect(response.body).toMatchObject({ error: { code, requestId: expect.any(String) } });
    expect(JSON.stringify(response.body)).not.toContain("stack");
  });
}

async function expectInstalledCoreApps(
  databaseService: DatabaseService,
  userId: string
): Promise<void> {
  const rows = await databaseService.db
    .select({ appId: appDefinitions.appId })
    .from(appInstallations)
    .innerJoin(appDefinitions, sql`${appInstallations.appDefinitionId} = ${appDefinitions.id}`)
    .where(sql`${appInstallations.userId} = ${userId} and ${appDefinitions.isCore} = true`);

  const installedCoreAppIds = rows.map((row) => row.appId).sort();

  expect(installedCoreAppIds).toEqual([CORE_APP_ID.APP_STORE, CORE_APP_ID.SETTINGS].sort());
}

function extractRefreshCookie(rawCookies: unknown): string {
  if (!Array.isArray(rawCookies)) {
    throw new Error("Expected set-cookie header");
  }

  const refreshCookie = rawCookies.find(
    (cookie): cookie is string =>
      typeof cookie === "string" && cookie.startsWith(`${AUTH_COOKIE.REFRESH_TOKEN}=`)
  );

  if (!refreshCookie) {
    throw new Error("Refresh cookie was not set");
  }

  return refreshCookie;
}

function extractRefreshTokenValue(refreshCookie: string): string {
  const [cookiePair] = refreshCookie.split(";");
  const [, value] = cookiePair?.split("=") ?? [];

  if (!value) {
    throw new Error("Refresh cookie value was not found");
  }

  return value;
}

function createDatabaseService(): DatabaseService {
  const configService = new ConfigService({
    DATABASE_URL: process.env.DATABASE_URL
  });
  return new DatabaseService(configService);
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
