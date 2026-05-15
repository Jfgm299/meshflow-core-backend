const REDACTED = "[redacted]";

const SENSITIVE_KEY_PATTERN = /authorization|cookie|set-cookie|password|secret|token|databaseurl|database_url/i;
const TOKEN_LIKE_PATTERN = /mfst_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const POSTGRES_URL_PATTERN = /postgres(?:ql)?:\/\/[^\s"']+/gi;

export const LOG_LEVEL = {
  INFO: "info",
  WARN: "warn",
  ERROR: "error"
} as const;

export type LogLevel = (typeof LOG_LEVEL)[keyof typeof LOG_LEVEL];

export interface StructuredLogRecord {
  timestamp?: string;
  level: LogLevel;
  context: string;
  event: string;
  message: string;
  requestId?: string | undefined;
  method?: string | undefined;
  path?: string | undefined;
  statusCode?: number | undefined;
  durationMs?: number | undefined;
  userId?: string | undefined;
  appId?: string | undefined;
  errorCode?: string | undefined;
  details?: unknown;
}

export class StructuredLogger {
  constructor(private readonly context: string) {}

  info(record: Omit<StructuredLogRecord, "level" | "context">): void {
    this.write(LOG_LEVEL.INFO, record);
  }

  warn(record: Omit<StructuredLogRecord, "level" | "context">): void {
    this.write(LOG_LEVEL.WARN, record);
  }

  error(record: Omit<StructuredLogRecord, "level" | "context">): void {
    this.write(LOG_LEVEL.ERROR, record);
  }

  sanitize(value: unknown): unknown {
    return sanitizeValue(value);
  }

  private write(level: LogLevel, record: Omit<StructuredLogRecord, "level" | "context">): void {
    const payload = sanitizeValue({
      timestamp: new Date().toISOString(),
      level,
      context: this.context,
      ...record
    });
    const line = JSON.stringify(payload);

    if (level === LOG_LEVEL.ERROR) {
      console.error(line);
      return;
    }

    if (level === LOG_LEVEL.WARN) {
      console.warn(line);
      return;
    }

    console.log(line);
  }
}

function sanitizeValue(value: unknown): unknown {
  if (typeof value === "string") {
    return sanitizeString(value);
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item));
  }

  if (typeof value === "object" && value !== null) {
    const sanitized: Record<string, unknown> = {};
    for (const [key, nestedValue] of Object.entries(value)) {
      sanitized[key] = SENSITIVE_KEY_PATTERN.test(key) ? REDACTED : sanitizeValue(nestedValue);
    }
    return sanitized;
  }

  return value;
}

function sanitizeString(value: string): string {
  return value.replace(TOKEN_LIKE_PATTERN, REDACTED).replace(POSTGRES_URL_PATTERN, REDACTED);
}
