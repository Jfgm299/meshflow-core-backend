import {
  APP_MANIFEST_JOB_METHOD,
  APP_MANIFEST_JOB_SCHEDULE_TYPE
} from "./app-manifest.types";

export const APP_MANIFEST_SCHEMA = {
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
    },
    jobs: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "path", "method", "schedule", "enabled"],
        properties: {
          id: { type: "string", pattern: "^[a-z][a-z0-9-]{2,62}$" },
          name: { type: "string", minLength: 1 },
          path: { type: "string", pattern: "^/.*" },
          method: { type: "string", const: APP_MANIFEST_JOB_METHOD.POST },
          schedule: {
            type: "object",
            additionalProperties: false,
            required: ["type", "time", "timezone"],
            properties: {
              type: { type: "string", const: APP_MANIFEST_JOB_SCHEDULE_TYPE.DAILY },
              time: { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" },
              timezone: { type: "string", minLength: 1 }
            }
          },
          enabled: { type: "boolean" },
          timeoutMs: { type: "integer", minimum: 100, maximum: 30000 }
        }
      }
    }
  }
} as const;
