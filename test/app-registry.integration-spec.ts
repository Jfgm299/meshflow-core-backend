import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import * as cookieParser from "cookie-parser";
import { and, eq, sql } from "drizzle-orm";
import * as request from "supertest";
import { AppModule } from "../src/app.module";
import { DatabaseService } from "../src/database/database.service";
import { appDefinitions, appJobDefinitions, appSettingsSchemas, appVersions } from "../src/database/schema";
import { APP_VERSION_STATUS, type AppVersionStatus } from "../src/database/schema/enums";
import { AppRegistryService } from "../src/modules/app-registry/app-registry.service";

const RUN_DATABASE_INTEGRATION_TESTS = process.env.RUN_DATABASE_INTEGRATION_TESTS === "true";

const describeDatabase = RUN_DATABASE_INTEGRATION_TESTS ? describe : describe.skip;

interface AuthResponseBody {
  accessToken: string;
}

interface CatalogVersionResponse {
  version: string;
  status: string;
}

interface CatalogAppResponse {
  appId: string;
  versions: CatalogVersionResponse[];
}

describeDatabase("App registry sync (integration)", () => {
  let app: INestApplication;
  let databaseService: DatabaseService;
  let appRegistryService: AppRegistryService;
  let tempRegistryDir: string;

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
    databaseService = app.get(DatabaseService);
    appRegistryService = app.get(AppRegistryService);
    tempRegistryDir = await mkdtemp(resolve(tmpdir(), "meshflow-registry-"));
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    await resetDatabase();
    process.env.REGISTRY_SOURCES = "";

    if (tempRegistryDir) {
      await rm(tempRegistryDir, { recursive: true, force: true });
    }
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
        const apps = response.body as CatalogAppResponse[];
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

  it("persists job definitions from manifest jobs during registry sync", async () => {
    const registryUrl = await writeRegistryFixture(tempRegistryDir, "jobs-app", [
      createManifestJob({ id: "daily-sync", name: "Daily sync", timeoutMs: 5000 }),
      createManifestJob({ id: "daily-report", name: "Daily report", path: "/jobs/report", enabled: false })
    ]);

    await expect(appRegistryService.syncSources([registryUrl])).resolves.toEqual({
      syncedApps: 1,
      syncedVersions: 1,
      failedApps: []
    });

    const definitions = await readJobDefinitions("jobs-app");

    expect(definitions).toEqual([
      expect.objectContaining({
        jobId: "daily-report",
        name: "Daily report",
        path: "/jobs/report",
        method: "POST",
        scheduleJson: { type: "daily", time: "03:30", timezone: "UTC" },
        enabled: false,
        timeoutMs: null
      }),
      expect.objectContaining({
        jobId: "daily-sync",
        name: "Daily sync",
        path: "/jobs/daily-sync",
        method: "POST",
        scheduleJson: { type: "daily", time: "03:30", timezone: "UTC" },
        enabled: true,
        timeoutMs: 5000
      })
    ]);
  });

  it("persists resolved settings schemas during registry sync", async () => {
    const registryUrl = await writeRegistryFixture(tempRegistryDir, "settings-schema-app", []);

    await expect(appRegistryService.syncSources([registryUrl])).resolves.toEqual({
      syncedApps: 1,
      syncedVersions: 1,
      failedApps: []
    });

    await expect(readSettingsSchemas("settings-schema-app")).resolves.toEqual([
      expect.objectContaining({
        schemaUrl: pathToFileURL(resolve(tempRegistryDir, "settings-schema-app-1.0.0-settings.schema.json")).toString(),
        schemaJson: { type: "object", additionalProperties: false, properties: {} }
      })
    ]);
  });

  it("fails registry sync when the settings schema is invalid", async () => {
    const registryUrl = await writeRegistryFixture(tempRegistryDir, "invalid-settings-schema-app", [], "1.0.0", {
      type: "invalid-json-schema-type"
    });

    await expect(appRegistryService.syncSources([registryUrl])).resolves.toEqual({
      syncedApps: 0,
      syncedVersions: 0,
      failedApps: [
        expect.objectContaining({
          appId: "invalid-settings-schema-app"
        })
      ]
    });
  });

  it("stores settings schemas per app version", async () => {
    const appId = "versioned-settings-schema-app";
    const firstRegistryUrl = await writeRegistryFixture(tempRegistryDir, appId, [], "1.0.0", {
      type: "object",
      additionalProperties: false,
      properties: { first: { type: "string" } }
    });
    const secondRegistryUrl = await writeRegistryFixture(tempRegistryDir, appId, [], "1.1.0", {
      type: "object",
      additionalProperties: false,
      properties: { second: { type: "boolean" } }
    });

    await appRegistryService.syncSources([firstRegistryUrl]);
    await appRegistryService.syncSources([secondRegistryUrl]);

    await expect(readSettingsSchemas(appId)).resolves.toEqual([
      expect.objectContaining({
        version: "1.0.0",
        schemaJson: { type: "object", additionalProperties: false, properties: { first: { type: "string" } } }
      }),
      expect.objectContaining({
        version: "1.1.0",
        schemaJson: { type: "object", additionalProperties: false, properties: { second: { type: "boolean" } } }
      })
    ]);
  });

  it("lists only the latest available catalog version and hides non-available versions", async () => {
    const accessToken = await loginAsAdmin(app);
    const appId = "latest-catalog-app";

    for (const version of ["1.0.0", "1.1.0", "2.0.0", "3.0.0"]) {
      const registryUrl = await writeRegistryFixture(tempRegistryDir, appId, [], version);
      await expect(appRegistryService.syncSources([registryUrl])).resolves.toEqual({
        syncedApps: 1,
        syncedVersions: 1,
        failedApps: []
      });
    }

    await setAppVersionStatus(appId, "2.0.0", APP_VERSION_STATUS.DEPRECATED);
    await setAppVersionStatus(appId, "3.0.0", APP_VERSION_STATUS.BLOCKED);

    await request(app.getHttpServer())
      .get("/app-store/apps")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200)
      .expect((response) => {
        const apps = response.body as CatalogAppResponse[];
        const catalogApp = apps.find((candidate) => candidate.appId === appId);

        expect(catalogApp?.versions).toEqual([
          expect.objectContaining({ version: "1.1.0", status: APP_VERSION_STATUS.AVAILABLE })
        ]);
      });

    await request(app.getHttpServer())
      .get(`/app-store/apps/${appId}`)
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200)
      .expect((response) => {
        const catalogApp = response.body as CatalogAppResponse;

        expect(catalogApp.versions).toEqual([
          expect.objectContaining({ version: "1.1.0", status: APP_VERSION_STATUS.AVAILABLE })
        ]);
      });
  });

  it("deprecates non-latest available versions and leaves latest and blocked unchanged", async () => {
    const appId = "deprecate-non-latest-app";

    for (const version of ["1.0.0", "1.1.0", "2.0.0", "3.0.0"]) {
      const registryUrl = await writeRegistryFixture(tempRegistryDir, appId, [], version);
      await expect(appRegistryService.syncSources([registryUrl])).resolves.toEqual({
        syncedApps: 1,
        syncedVersions: 1,
        failedApps: []
      });
    }

    await setAppVersionStatus(appId, "3.0.0", APP_VERSION_STATUS.BLOCKED);

    const firstResult = await appRegistryService.deprecateNonLatestVersions();

    expect(firstResult.scannedAppDefinitions).toBeGreaterThanOrEqual(1);
    expect(firstResult.deprecatedVersions).toBeGreaterThanOrEqual(2);
    expect(firstResult.skippedLatestVersions).toBeGreaterThanOrEqual(1);

    await expect(readAppVersions(appId)).resolves.toEqual([
      { version: "1.0.0", status: APP_VERSION_STATUS.DEPRECATED },
      { version: "1.1.0", status: APP_VERSION_STATUS.DEPRECATED },
      { version: "2.0.0", status: APP_VERSION_STATUS.AVAILABLE },
      { version: "3.0.0", status: APP_VERSION_STATUS.BLOCKED }
    ]);

    await expect(appRegistryService.deprecateNonLatestVersions()).resolves.toEqual({
      scannedAppDefinitions: firstResult.scannedAppDefinitions,
      deprecatedVersions: 0,
      skippedLatestVersions: firstResult.skippedLatestVersions,
      skippedNoAvailableLatest: firstResult.skippedNoAvailableLatest
    });
  });

  it("replaces stale job definitions when the same app version is re-synced", async () => {
    const firstRegistryUrl = await writeRegistryFixture(tempRegistryDir, "replace-jobs-app", [
      createManifestJob({ id: "old-job", name: "Old job" })
    ]);
    await appRegistryService.syncSources([firstRegistryUrl]);

    const secondRegistryUrl = await writeRegistryFixture(tempRegistryDir, "replace-jobs-app", [
      createManifestJob({ id: "new-job", name: "New job", path: "/jobs/new" })
    ]);
    await appRegistryService.syncSources([secondRegistryUrl]);

    await expect(readJobDefinitions("replace-jobs-app")).resolves.toEqual([
      expect.objectContaining({ jobId: "new-job", name: "New job", path: "/jobs/new" })
    ]);

    const noJobsRegistryUrl = await writeRegistryFixture(tempRegistryDir, "replace-jobs-app", []);
    await appRegistryService.syncSources([noJobsRegistryUrl]);

    await expect(readJobDefinitions("replace-jobs-app")).resolves.toEqual([]);
  });

  it("enforces unique job ids for the same app version", async () => {
    const registryUrl = await writeRegistryFixture(tempRegistryDir, "unique-jobs-app", [
      createManifestJob({ id: "unique-job", name: "Unique job" })
    ]);
    await appRegistryService.syncSources([registryUrl]);

    const [version] = await databaseService.db
      .select({ id: appVersions.id })
      .from(appVersions)
      .innerJoin(appDefinitions, eq(appVersions.appDefinitionId, appDefinitions.id))
      .where(eq(appDefinitions.appId, "unique-jobs-app"));

    if (!version) {
      throw new Error("Expected unique-jobs-app version to exist");
    }

    await expect(
      databaseService.db.insert(appJobDefinitions).values({
        appVersionId: version.id,
        jobId: "unique-job",
        name: "Duplicate unique job",
        path: "/jobs/duplicate",
        method: "POST",
        scheduleJson: { type: "daily", time: "03:30", timezone: "UTC" },
        enabled: true
      })
    ).rejects.toThrow();
  });

  async function readJobDefinitions(appId: string): Promise<Array<typeof appJobDefinitions.$inferSelect>> {
    return databaseService.db
      .select({
        id: appJobDefinitions.id,
        appVersionId: appJobDefinitions.appVersionId,
        jobId: appJobDefinitions.jobId,
        name: appJobDefinitions.name,
        path: appJobDefinitions.path,
        method: appJobDefinitions.method,
        scheduleJson: appJobDefinitions.scheduleJson,
        enabled: appJobDefinitions.enabled,
        timeoutMs: appJobDefinitions.timeoutMs,
        createdAt: appJobDefinitions.createdAt,
        updatedAt: appJobDefinitions.updatedAt
      })
      .from(appJobDefinitions)
      .innerJoin(appVersions, eq(appJobDefinitions.appVersionId, appVersions.id))
      .innerJoin(appDefinitions, eq(appVersions.appDefinitionId, appDefinitions.id))
      .where(eq(appDefinitions.appId, appId))
      .orderBy(appJobDefinitions.jobId);
  }

  async function setAppVersionStatus(
    appId: string,
    version: string,
    status: AppVersionStatus
  ): Promise<void> {
    const [targetVersion] = await databaseService.db
      .select({ id: appVersions.id })
      .from(appVersions)
      .innerJoin(appDefinitions, eq(appVersions.appDefinitionId, appDefinitions.id))
      .where(and(eq(appDefinitions.appId, appId), eq(appVersions.version, version)));

    if (!targetVersion) {
      throw new Error(`Expected ${appId} ${version} to exist`);
    }

    await databaseService.db
      .update(appVersions)
      .set({ status })
      .where(eq(appVersions.id, targetVersion.id));
  }

  async function readAppVersions(
    appId: string
  ): Promise<Array<{ version: string; status: AppVersionStatus }>> {
    return databaseService.db
      .select({ version: appVersions.version, status: appVersions.status })
      .from(appVersions)
      .innerJoin(appDefinitions, eq(appVersions.appDefinitionId, appDefinitions.id))
      .where(eq(appDefinitions.appId, appId))
      .orderBy(appVersions.version) as Promise<Array<{ version: string; status: AppVersionStatus }>>;
  }

  async function readSettingsSchemas(
    appId: string
  ): Promise<Array<{ version: string; schemaUrl: string; schemaJson: unknown }>> {
    return databaseService.db
      .select({
        version: appVersions.version,
        schemaUrl: appSettingsSchemas.schemaUrl,
        schemaJson: appSettingsSchemas.schemaJson
      })
      .from(appSettingsSchemas)
      .innerJoin(appVersions, eq(appSettingsSchemas.appVersionId, appVersions.id))
      .innerJoin(appDefinitions, eq(appVersions.appDefinitionId, appDefinitions.id))
      .where(eq(appDefinitions.appId, appId))
      .orderBy(appVersions.version);
  }
});

interface ManifestJobFixture {
  id: string;
  name: string;
  path: string;
  method: "POST";
  schedule: ManifestJobScheduleFixture;
  enabled: boolean;
  timeoutMs?: number;
}

interface ManifestJobScheduleFixture {
  type: "daily";
  time: string;
  timezone: string;
}

interface ManifestJobFixtureOverrides {
  id: string;
  name: string;
  path?: string;
  enabled?: boolean;
  timeoutMs?: number;
}

function createManifestJob(overrides: ManifestJobFixtureOverrides): ManifestJobFixture {
  return {
    id: overrides.id,
    name: overrides.name,
    path: overrides.path ?? `/jobs/${overrides.id}`,
    method: "POST",
    schedule: { type: "daily", time: "03:30", timezone: "UTC" },
    enabled: overrides.enabled ?? true,
    ...(overrides.timeoutMs === undefined ? {} : { timeoutMs: overrides.timeoutMs })
  };
}

async function writeRegistryFixture(
  directory: string,
  appId: string,
  jobs: ManifestJobFixture[],
  version = "1.0.0",
  settingsSchema: Record<string, unknown> = { type: "object", additionalProperties: false, properties: {} }
): Promise<string> {
  const manifestFileName = `${appId}-${version}-manifest.json`;
  const registryFileName = `${appId}-${version}-registry.json`;
  const settingsSchemaFileName = `${appId}-${version}-settings.schema.json`;

  await writeFile(
    resolve(directory, manifestFileName),
    JSON.stringify(
      {
        schemaVersion: "1.0",
        id: appId,
        name: appId,
        version,
        type: "remote-service",
        publisher: "meshflow",
        compatibility: { core: ">=1.0.0" },
        service: {
          baseUrl: "http://localhost:14010",
          healthPath: "/health",
          openapiPath: "/openapi.json"
        },
        permissions: [],
        settings: { schema: `./${settingsSchemaFileName}` },
        collections: [],
        automations: { manifest: "./automations.json" },
        ...(jobs.length === 0 ? {} : { jobs })
      },
      null,
      2
    )
  );

  await writeFile(
    resolve(directory, settingsSchemaFileName),
    JSON.stringify(settingsSchema, null, 2)
  );

  await writeFile(
    resolve(directory, registryFileName),
    JSON.stringify(
      {
        schemaVersion: "1.0",
        apps: [
          {
            id: appId,
            latestVersion: version,
            manifestUrl: `./${manifestFileName}`,
            packageUrl: "./package.txt",
            checksum: "sha256:8f453d36f85c09ca38aa7786ddb067972d64c96796d297974857c42cf298baf2"
          }
        ]
      },
      null,
      2
    )
  );

  return pathToFileURL(resolve(directory, registryFileName)).toString();
}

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
      app_settings_schemas,
      app_installations,
      app_job_definitions,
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
