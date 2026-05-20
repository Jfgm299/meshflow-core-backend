import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { sql } from "drizzle-orm";
import { DatabaseService } from "../src/database/database.service";
import { appJobDefinitions, appJobRuns, appRecords, roles, userRoles, users } from "../src/database/schema";

const RUN_DATABASE_INTEGRATION_TESTS = process.env.RUN_DATABASE_INTEGRATION_TESTS === "true";

const describeDatabase = RUN_DATABASE_INTEGRATION_TESTS ? describe : describe.skip;

describeDatabase("Database schema (integration)", () => {
  let service: DatabaseService;

  beforeAll(async () => {
    const configService = new ConfigService({
      DATABASE_URL: process.env.DATABASE_URL
    });

    service = new DatabaseService(configService);
    await service.onModuleInit();
  });

  afterAll(async () => {
    await service.db.delete(appRecords);
    await service.db.delete(appJobRuns);
    await service.db.delete(appJobDefinitions);
    await service.db.delete(userRoles);
    await service.db.delete(roles);
    await service.db.delete(users);
    await service.onModuleDestroy();
  });

  it("has all V1 core tables", async () => {
    const result = await service.db.execute<{ table_name: string }>(sql`
      select table_name
      from information_schema.tables
      where table_schema = 'public'
      order by table_name
    `);

    const tableNames = result.rows.map((row) => row.table_name);

    expect(tableNames).toEqual(
      expect.arrayContaining([
        "app_collections",
        "app_definitions",
        "app_installations",
        "app_job_definitions",
        "app_job_runs",
        "app_permissions",
        "app_records",
        "app_settings",
        "app_versions",
        "audit_logs",
        "event_logs",
        "roles",
        "service_tokens",
        "user_roles",
        "user_sessions",
        "users"
      ])
    );
  });

  it("enforces unique user email", async () => {
    const email = `schema-${randomUUID()}@meshflow.local`;

    await service.db.insert(users).values({
      email,
      passwordHash: "hash"
    });

    await expect(
      service.db.insert(users).values({
        email,
        passwordHash: "hash"
      })
    ).rejects.toThrow();
  });

  it("enforces unique role assignment", async () => {
    const [user] = await service.db
      .insert(users)
      .values({
        email: `role-${randomUUID()}@meshflow.local`,
        passwordHash: "hash"
      })
      .returning();

    const [role] = await service.db
      .insert(roles)
      .values({
        name: `role-${randomUUID()}`
      })
      .returning();

    if (!user || !role) {
      throw new Error("Failed to create schema test user or role");
    }

    await service.db.insert(userRoles).values({
      userId: user.id,
      roleId: role.id
    });

    await expect(
      service.db.insert(userRoles).values({
        userId: user.id,
        roleId: role.id
      })
    ).rejects.toThrow();
  });

  it("stores app record data as jsonb", async () => {
    const result = await service.db.execute<{ data_type: string }>(sql`
      select data_type
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'app_records'
        and column_name = 'data'
    `);

    expect(result.rows[0]?.data_type).toBe("jsonb");
  });
});
