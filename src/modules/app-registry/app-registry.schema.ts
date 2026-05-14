import type { JSONSchemaType } from "ajv";
import type { AppRegistryDocument } from "./app-registry.types";

export const APP_REGISTRY_SCHEMA: JSONSchemaType<AppRegistryDocument> = {
  type: "object",
  additionalProperties: false,
  required: ["schemaVersion", "apps"],
  properties: {
    schemaVersion: { type: "string", const: "1.0" },
    apps: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "latestVersion", "manifestUrl", "packageUrl", "checksum"],
        properties: {
          id: { type: "string", pattern: "^[a-z][a-z0-9-]{2,62}$" },
          latestVersion: { type: "string", minLength: 1 },
          manifestUrl: { type: "string", minLength: 1 },
          packageUrl: { type: "string", minLength: 1 },
          checksum: { type: "string", pattern: "^(sha256:)?[a-fA-F0-9]{64}$" }
        }
      }
    }
  }
};
