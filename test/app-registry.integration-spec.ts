import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import * as cookieParser from "cookie-parser";
import { sql } from "drizzle-orm";
import * as request from "supertest";
import { AppModule } from "../src/app.module";
import { DatabaseService } from "../src/database/database.service";

const RUN_DATABASE_INTEGRATION_TESTS = process.env.RUN_DATABASE_INTEGRATION_TESTS === "true";

const describeDatabase = RUN_DATABASE_INTEGRATION_TESTS ? describe : describe.skip;

interface AuthResponseBody {
  accessToken: string;
}

describeDatabase("App registry sync (integration)", () => {
  let app: INestApplication;

  beforeAll(async () => {
    await resetDatabase();
    const registryPath = resolve(process.cwd(), "test/fixtures/registry/valid-registry.json");
    process.env.REGISTRY_SOURCES = pathToFileURL(registryPath).toString();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule]
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    await resetDatabase();
    process.env.REGISTRY_SOURCES = "";
  });

  it("syncs configured registry sources and lists catalog apps", async () => {
    const accessToken = await loginAsAdmin(app);

    await request(app.getHttpServer())
      .post("/app-store/sync")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(201)
      .expect((response) => {
        expect(response.body).toEqual({ syncedApps: 1, syncedVersions: 1, failedApps: [] });
      });

    await request(app.getHttpServer())
      .get("/app-store/apps")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200)
      .expect((response) => {
        const apps = response.body as Array<{ appId: string; versions: Array<{ version: string }> }>;
        expect(apps.map((catalogApp) => catalogApp.appId)).toEqual(
          expect.arrayContaining(["app-store", "settings", "expenses"])
        );
        expect(apps.find((catalogApp) => catalogApp.appId === "expenses")?.versions[0]?.version).toBe(
          "1.0.0"
        );
      });

    await request(app.getHttpServer())
      .get("/app-store/apps/expenses")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200)
      .expect((response) => {
        expect(response.body.appId).toBe("expenses");
      });
  });
});

async function loginAsAdmin(app: INestApplication): Promise<string> {
  const loginResponse = await request(app.getHttpServer())
    .post("/auth/login")
    .send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD })
    .expect(201);

  return (loginResponse.body as AuthResponseBody).accessToken;
}

async function resetDatabase(): Promise<void> {
  const databaseService = new DatabaseService(
    new ConfigService({ DATABASE_URL: process.env.DATABASE_URL })
  );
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
