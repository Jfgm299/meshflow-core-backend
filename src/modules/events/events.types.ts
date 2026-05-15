export const EVENT_TYPE = {
  STORAGE_RECORD_CREATED: "storage.record.created",
  STORAGE_RECORD_UPDATED: "storage.record.updated",
  STORAGE_RECORD_DELETED: "storage.record.deleted"
} as const;

export type EventType = (typeof EVENT_TYPE)[keyof typeof EVENT_TYPE];

export interface EventLogInput {
  eventType: EventType;
  appDefinitionId: string;
  userId: string;
  payload?: Record<string, unknown>;
}

export interface StorageEventPayloadInput {
  recordId: string;
  collection: string;
}
