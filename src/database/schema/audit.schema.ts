import { jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { appDefinitions } from "./apps.schema";
import { users } from "./users.schema";

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  actorType: text("actor_type").notNull(),
  actorId: text("actor_id").notNull(),
  action: text("action").notNull(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  metadata: jsonb("metadata").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
});

export const eventLogs = pgTable("event_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventType: text("event_type").notNull(),
  appDefinitionId: uuid("app_definition_id").references(() => appDefinitions.id, {
    onDelete: "set null"
  }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  payload: jsonb("payload").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
});
