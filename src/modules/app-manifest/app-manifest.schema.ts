import type { JSONSchemaType } from "ajv";
import type { AppManifest } from "./app-manifest.types";

export const APP_MANIFEST_SCHEMA: JSONSchemaType<AppManifest> = {
  type: "object",
  additionalProperties: false,
  required: [
    "schemaVersion",
    "id",
    "name",
    "version",
    "type",
    "publisher",
    "compatibility",
    "service",
    "permissions",
    "settings",
    "collections",
    "automations"
  ],
  properties: {
    schemaVersion: { type: "string", const: "1.0" },
    id: { type: "string", pattern: "^[a-z][a-z0-9-]{2,62}$" },
    name: { type: "string", minLength: 1 },
    version: { type: "string", minLength: 1 },
    type: { type: "string", const: "remote-service" },
    publisher: { type: "string", minLength: 1 },
    compatibility: {
      type: "object",
      additionalProperties: false,
      required: ["core"],
      properties: {
        core: { type: "string", minLength: 1 }
      }
    },
    service: {
      type: "object",
      additionalProperties: false,
      required: ["baseUrl", "healthPath", "openapiPath"],
      properties: {
        baseUrl: { type: "string", minLength: 1 },
        healthPath: { type: "string", pattern: "^/.*" },
        openapiPath: { type: "string", pattern: "^/.*" }
      }
    },
    permissions: {
      type: "array",
      uniqueItems: true,
      items: { type: "string", minLength: 1 }
    },
    settings: {
      type: "object",
      additionalProperties: false,
      required: ["schema"],
      properties: {
        schema: { type: "string", minLength: 1 }
      }
    },
    collections: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "schema"],
        properties: {
          name: { type: "string", pattern: "^[a-z][a-z0-9-]{1,62}$" },
          schema: { type: "string", minLength: 1 }
        }
      }
    },
    automations: {
      type: "object",
      additionalProperties: false,
      required: ["manifest"],
      properties: {
        manifest: { type: "string", minLength: 1 }
      }
    }
  }
};
