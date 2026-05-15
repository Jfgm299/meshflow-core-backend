import type { StorageEventPayloadInput } from "./events.types";

export function buildStorageEventPayload(input: StorageEventPayloadInput): Record<string, unknown> {
  return {
    recordId: input.recordId,
    collection: input.collection
  };
}
