import { relations } from "drizzle-orm";
import { boolean, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { APP_INSTALLATION_STATUS, APP_JOB_RUN_STATUS, APP_TYPE, APP_VERSION_STATUS, SERVICE_TOKEN_STATUS } from "./enums";
import { users } from "./users.schema";

export const appDefinitions = pgTable(
  "app_definitions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appId: text("app_id").notNull(),
    name: text("name").notNull(),
    publisher: text("publisher").notNull(),
    type: text("type").notNull().default(APP_TYPE.REMOTE_SERVICE),
    isCore: boolean("is_core").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => ({
    appIdUnique: uniqueIndex("app_definitions_app_id_unique_idx").on(table.appId)
  })
);

export const appVersions = pgTable(
  "app_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appDefinitionId: uuid("app_definition_id")
      .notNull()
      .references(() => appDefinitions.id, { onDelete: "cascade" }),
    version: text("version").notNull(),
    coreCompatibility: text("core_compatibility").notNull(),
    manifestUrl: text("manifest_url").notNull(),
    packageUrl: text("package_url"),
    checksum: text("checksum"),
    baseUrl: text("base_url").notNull(),
    healthPath: text("health_path").notNull(),
    openapiPath: text("openapi_path").notNull(),
    manifestJson: jsonb("manifest_json").notNull(),
    status: text("status").notNull().default(APP_VERSION_STATUS.AVAILABLE),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => ({
    appVersionUnique: uniqueIndex("app_versions_app_definition_id_version_unique_idx").on(
      table.appDefinitionId,
      table.version
    )
  })
);

export const appInstallations = pgTable(
  "app_installations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    appDefinitionId: uuid("app_definition_id")
      .notNull()
      .references(() => appDefinitions.id, { onDelete: "cascade" }),
    appVersionId: uuid("app_version_id")
      .notNull()
      .references(() => appVersions.id, { onDelete: "restrict" }),
    status: text("status").notNull().default(APP_INSTALLATION_STATUS.INSTALLED),
    installedAt: timestamp("installed_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    uninstalledAt: timestamp("uninstalled_at", { withTimezone: true })
  },
  (table) => ({
    userAppUnique: uniqueIndex("app_installations_user_id_app_definition_id_unique_idx").on(
      table.userId,
      table.appDefinitionId
    )
  })
);

export const appPermissions = pgTable(
  "app_permissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appVersionId: uuid("app_version_id")
      .notNull()
      .references(() => appVersions.id, { onDelete: "cascade" }),
    permission: text("permission").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => ({
    appPermissionUnique: uniqueIndex("app_permissions_app_version_id_permission_unique_idx").on(
      table.appVersionId,
      table.permission
    )
  })
);

export const appCollections = pgTable(
  "app_collections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appVersionId: uuid("app_version_id")
      .notNull()
      .references(() => appVersions.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    schemaJson: jsonb("schema_json").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => ({
    appCollectionUnique: uniqueIndex("app_collections_app_version_id_name_unique_idx").on(
      table.appVersionId,
      table.name
    )
  })
);

export const appSettingsSchemas = pgTable(
  "app_settings_schemas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appVersionId: uuid("app_version_id")
      .notNull()
      .references(() => appVersions.id, { onDelete: "cascade" }),
    schemaUrl: text("schema_url").notNull(),
    schemaJson: jsonb("schema_json").notNull(),
    schemaHash: text("schema_hash"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => ({
    appSettingsSchemaVersionUnique: uniqueIndex("app_settings_schemas_app_version_id_unique_idx").on(
      table.appVersionId
    )
  })
);

export const appJobDefinitions = pgTable(
  "app_job_definitions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appVersionId: uuid("app_version_id")
      .notNull()
      .references(() => appVersions.id, { onDelete: "cascade" }),
    jobId: text("job_id").notNull(),
    name: text("name").notNull(),
    path: text("path").notNull(),
    method: text("method").notNull(),
    scheduleJson: jsonb("schedule_json").notNull(),
    enabled: boolean("enabled").notNull(),
    timeoutMs: integer("timeout_ms"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => ({
    appJobDefinitionUnique: uniqueIndex("app_job_definitions_app_version_id_job_id_unique_idx").on(
      table.appVersionId,
      table.jobId
    )
  })
);

export const appJobRuns = pgTable(
  "app_job_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appJobDefinitionId: uuid("app_job_definition_id")
      .notNull()
      .references(() => appJobDefinitions.id, { onDelete: "cascade" }),
    appInstallationId: uuid("app_installation_id")
      .notNull()
      .references(() => appInstallations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    runKey: text("run_key").notNull(),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    status: text("status").notNull().default(APP_JOB_RUN_STATUS.PENDING),
    requestId: text("request_id"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    remoteStatus: integer("remote_status"),
    resultJson: jsonb("result_json"),
    errorJson: jsonb("error_json"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => ({
    appJobRunUnique: uniqueIndex("app_job_runs_definition_installation_run_key_unique_idx").on(
      table.appJobDefinitionId,
      table.appInstallationId,
      table.runKey
    )
  })
);

export const appSettings = pgTable(
  "app_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    appDefinitionId: uuid("app_definition_id")
      .notNull()
      .references(() => appDefinitions.id, { onDelete: "cascade" }),
    settingsJson: jsonb("settings_json").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => ({
    appSettingsUnique: uniqueIndex("app_settings_user_id_app_definition_id_unique_idx").on(
      table.userId,
      table.appDefinitionId
    )
  })
);

export const serviceTokens = pgTable(
  "service_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appDefinitionId: uuid("app_definition_id")
      .notNull()
      .references(() => appDefinitions.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    scopes: jsonb("scopes").notNull().default([]),
    status: text("status").notNull().default(SERVICE_TOKEN_STATUS.ACTIVE),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true })
  },
  (table) => ({
    tokenHashUnique: uniqueIndex("service_tokens_token_hash_unique_idx").on(table.tokenHash)
  })
);

export const appDefinitionsRelations = relations(appDefinitions, ({ many }) => ({
  versions: many(appVersions),
  installations: many(appInstallations),
  settings: many(appSettings),
  serviceTokens: many(serviceTokens)
}));

export const appVersionsRelations = relations(appVersions, ({ one, many }) => ({
  appDefinition: one(appDefinitions, {
    fields: [appVersions.appDefinitionId],
    references: [appDefinitions.id]
  }),
  permissions: many(appPermissions),
  collections: many(appCollections),
  settingsSchema: one(appSettingsSchemas),
  jobDefinitions: many(appJobDefinitions),
  installations: many(appInstallations)
}));

export const appSettingsSchemasRelations = relations(appSettingsSchemas, ({ one }) => ({
  appVersion: one(appVersions, {
    fields: [appSettingsSchemas.appVersionId],
    references: [appVersions.id]
  })
}));

export const appJobDefinitionsRelations = relations(appJobDefinitions, ({ one, many }) => ({
  appVersion: one(appVersions, {
    fields: [appJobDefinitions.appVersionId],
    references: [appVersions.id]
  }),
  runs: many(appJobRuns)
}));

export const appJobRunsRelations = relations(appJobRuns, ({ one }) => ({
  jobDefinition: one(appJobDefinitions, {
    fields: [appJobRuns.appJobDefinitionId],
    references: [appJobDefinitions.id]
  }),
  installation: one(appInstallations, {
    fields: [appJobRuns.appInstallationId],
    references: [appInstallations.id]
  }),
  user: one(users, {
    fields: [appJobRuns.userId],
    references: [users.id]
  })
}));

export const appInstallationsRelations = relations(appInstallations, ({ one, many }) => ({
  user: one(users, {
    fields: [appInstallations.userId],
    references: [users.id]
  }),
  appDefinition: one(appDefinitions, {
    fields: [appInstallations.appDefinitionId],
    references: [appDefinitions.id]
  }),
  appVersion: one(appVersions, {
    fields: [appInstallations.appVersionId],
    references: [appVersions.id]
  }),
  jobRuns: many(appJobRuns)
}));
