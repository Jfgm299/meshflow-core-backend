export interface AppConfiguration {
  nodeEnv: string;
  port: number;
  databaseUrl: string;
  jwtAccessSecret: string;
  jwtAccessTtlSeconds: number;
  refreshSessionTtlDays: number;
  adminEmail: string | undefined;
  adminPassword: string | undefined;
  registrySources: string[];
}

export function configuration(): AppConfiguration {
  return {
    nodeEnv: process.env.NODE_ENV ?? "development",
    port: Number(process.env.PORT ?? 3000),
    databaseUrl: process.env.DATABASE_URL ?? "",
    jwtAccessSecret: process.env.JWT_ACCESS_SECRET ?? "",
    jwtAccessTtlSeconds: Number(process.env.JWT_ACCESS_TTL_SECONDS ?? 900),
    refreshSessionTtlDays: Number(process.env.REFRESH_SESSION_TTL_DAYS ?? 30),
    adminEmail: process.env.ADMIN_EMAIL,
    adminPassword: process.env.ADMIN_PASSWORD,
    registrySources: (process.env.REGISTRY_SOURCES ?? "")
      .split(",")
      .map((source) => source.trim())
      .filter((source) => source.length > 0)
  };
}
