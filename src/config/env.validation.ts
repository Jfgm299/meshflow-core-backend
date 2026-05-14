interface RequiredEnvironmentVariables {
  DATABASE_URL: string;
}

const REQUIRED_ENVIRONMENT_VARIABLES = {
  DATABASE_URL: "DATABASE_URL"
} as const satisfies Record<keyof RequiredEnvironmentVariables, keyof RequiredEnvironmentVariables>;

export function validateEnvironment(config: Record<string, unknown>): Record<string, unknown> {
  const databaseUrl = config[REQUIRED_ENVIRONMENT_VARIABLES.DATABASE_URL];

  if (typeof databaseUrl !== "string" || databaseUrl.trim().length === 0) {
    throw new Error("DATABASE_URL is required");
  }

  return config;
}
