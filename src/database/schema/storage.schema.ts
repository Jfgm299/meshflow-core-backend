import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { appDefinitions, appVersions } from "./apps.schema";
import { users } from "./users.schema";

export const appRecords = pgTable(
  "app_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appDefinitionId: uuid("app_definition_id")
      .notNull()
      .references(() => appDefinitions.id, { onDelete: "cascade" }),
    appVersionId: uuid("app_version_id").references(() => appVersions.id, { onDelete: "set null" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    collectionName: text("collection_name").notNull(),
    data: jsonb("data").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => ({
    ownerCollectionIdx: index("app_records_user_app_collection_idx").on(
      table.userId,
      table.appDefinitionId,
      table.collectionName
    ),
    appCollectionIdx: index("app_records_app_collection_idx").on(
      table.appDefinitionId,
      table.collectionName
    )
  })
);
