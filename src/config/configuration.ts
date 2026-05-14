export interface AppConfiguration {
  nodeEnv: string;
  port: number;
  databaseUrl: string;
}

export function configuration(): AppConfiguration {
  return {
    nodeEnv: process.env.NODE_ENV ?? "development",
    port: Number(process.env.PORT ?? 3000),
    databaseUrl: process.env.DATABASE_URL ?? ""
  };
}
