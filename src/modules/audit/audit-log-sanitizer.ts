const REDACTED = "[redacted]";

const SENSITIVE_KEY_PATTERN = /(^|[-_])(authorization|cookie|password|secret|token|credential|database[-_]?url|db[-_]?url|data|payload)($|[-_])/i;
const SENSITIVE_KEY_PARTS = [
  "authorization",
  "cookie",
  "password",
  "secret",
  "credential",
  "databaseurl",
  "dburl"
] as const;
const SERVICE_TOKEN_PATTERN = /mfst_[A-Za-z0-9_-]+/g;
const JWT_PATTERN = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const POSTGRES_URL_PATTERN = /postgres(?:ql)?:\/\/[^\s"']+/gi;
const DATABASE_URL_ASSIGNMENT_PATTERN = /DATABASE_URL\s*=\s*[^\s"']+/gi;
const COOKIE_ASSIGNMENT_PATTERN = /(?:^|;\s*)[A-Za-z0-9_-]*cookie[A-Za-z0-9_-]*=[^;\s]+/gi;
const AUTHORIZATION_VALUE_PATTERN = /authorization\s*[:=]\s*bearer\s+[^\s"']+/gi;

export function sanitizeLogObject(input: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!input) {
    return {};
  }

  const sanitized = sanitizeValue(input);
  return isRecord(sanitized) ? sanitized : {};
}

function sanitizeValue(value: unknown): unknown {
  if (typeof value === "string") {
    return sanitizeString(value);
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item));
  }

  if (isRecord(value)) {
    const sanitizedEntries = Object.entries(value)
      .filter(([key]) => !isSensitiveKey(key))
      .map(([key, nestedValue]) => [key, sanitizeValue(nestedValue)] as const);
    return Object.fromEntries(sanitizedEntries) as Record<string, unknown>;
  }

  return value;
}

function sanitizeString(value: string): string {
  return value
    .replace(SERVICE_TOKEN_PATTERN, REDACTED)
    .replace(JWT_PATTERN, REDACTED)
    .replace(POSTGRES_URL_PATTERN, REDACTED)
    .replace(DATABASE_URL_ASSIGNMENT_PATTERN, `DATABASE_URL=${REDACTED}`)
    .replace(AUTHORIZATION_VALUE_PATTERN, REDACTED)
    .replace(COOKIE_ASSIGNMENT_PATTERN, REDACTED);
}

function isSensitiveKey(key: string): boolean {
  const normalizedKey = key.toLowerCase().replace(/[-_]/g, "");
  return (
    key === "data" ||
    key === "payload" ||
    normalizedKey.endsWith("token") ||
    SENSITIVE_KEY_PATTERN.test(key) ||
    SENSITIVE_KEY_PARTS.some((part) => normalizedKey.includes(part))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
