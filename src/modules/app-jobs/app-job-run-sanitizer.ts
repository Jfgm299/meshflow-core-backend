const MAX_OBJECT_KEYS = 20;
const MAX_ARRAY_ITEMS = 20;
const MAX_STRING_LENGTH = 500;
const MAX_DEPTH = 4;

const SENSITIVE_KEY_FRAGMENT = {
  AUTHORIZATION: "authorization",
  COOKIE: "cookie",
  TOKEN: "token",
  SECRET: "secret",
  PASSWORD: "password",
  BODY: "body",
  HEADERS: "headers",
  RESPONSE: "response",
  REQUEST: "request",
  STACK: "stack"
} as const;

const ERROR_METADATA_KEY = {
  NAME: "name",
  MESSAGE: "message",
  CODE: "code",
  STATUS: "status",
  STATUS_CODE: "statusCode",
  DETAILS: "details"
} as const;

const ERROR_METADATA_KEYS = [
  ERROR_METADATA_KEY.NAME,
  ERROR_METADATA_KEY.MESSAGE,
  ERROR_METADATA_KEY.CODE,
  ERROR_METADATA_KEY.STATUS,
  ERROR_METADATA_KEY.STATUS_CODE,
  ERROR_METADATA_KEY.DETAILS
] as const;

type PlainRecord = Record<string, unknown>;

export function sanitizeJobRunResultMetadata(metadata: unknown): unknown {
  return sanitizeSafeJson(metadata, 0);
}

export function sanitizeJobRunErrorMetadata(error: unknown): unknown {
  if (error instanceof Error) {
    return sanitizeSafeJson({ name: error.name, message: error.message }, 0);
  }

  if (!isPlainRecord(error)) {
    return sanitizeSafeJson({ message: String(error) }, 0);
  }

  const safeError: PlainRecord = {};
  for (const key of ERROR_METADATA_KEYS) {
    if (key in error) {
      safeError[key] = sanitizeSafeJson(error[key], 1);
    }
  }

  if (!(ERROR_METADATA_KEY.MESSAGE in safeError)) {
    safeError[ERROR_METADATA_KEY.MESSAGE] = "Job failed";
  }

  return safeError;
}

function sanitizeSafeJson(value: unknown, depth: number): unknown {
  if (value === null || typeof value === "boolean" || typeof value === "number") {
    return value;
  }

  if (typeof value === "string") {
    return value.slice(0, MAX_STRING_LENGTH);
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (depth >= MAX_DEPTH) {
    return "[truncated]";
  }

  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY_ITEMS).map((item) => sanitizeSafeJson(item, depth + 1));
  }

  if (!isPlainRecord(value)) {
    return null;
  }

  const sanitized: PlainRecord = {};
  for (const [key, childValue] of Object.entries(value).slice(0, MAX_OBJECT_KEYS)) {
    if (isSensitiveKey(key)) {
      continue;
    }
    sanitized[key] = sanitizeSafeJson(childValue, depth + 1);
  }

  return sanitized;
}

function isPlainRecord(value: unknown): value is PlainRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase();
  return Object.values(SENSITIVE_KEY_FRAGMENT).some((fragment) => normalized.includes(fragment));
}
