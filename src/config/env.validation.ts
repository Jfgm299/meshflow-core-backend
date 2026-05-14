interface RequiredEnvironmentVariables {
  DATABASE_URL: string;
  JWT_ACCESS_SECRET: string;
}

const REQUIRED_ENVIRONMENT_VARIABLES = {
  DATABASE_URL: "DATABASE_URL",
  JWT_ACCESS_SECRET: "JWT_ACCESS_SECRET"
} as const satisfies Record<keyof RequiredEnvironmentVariables, keyof RequiredEnvironmentVariables>;

export function validateEnvironment(config: Record<string, unknown>): Record<string, unknown> {
  const databaseUrl = config[REQUIRED_ENVIRONMENT_VARIABLES.DATABASE_URL];

  if (typeof databaseUrl !== "string" || databaseUrl.trim().length === 0) {
    throw new Error("DATABASE_URL is required");
  }

  const jwtAccessSecret = config[REQUIRED_ENVIRONMENT_VARIABLES.JWT_ACCESS_SECRET];

  if (typeof jwtAccessSecret !== "string" || jwtAccessSecret.trim().length === 0) {
    throw new Error("JWT_ACCESS_SECRET is required");
  }

  return config;
}
