import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { drizzle, NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";
import type { NodePgTransaction } from "drizzle-orm/node-postgres";
import type { ExtractTablesWithRelations } from "drizzle-orm";

const DATABASE_CONNECTION_STATUS = {
  UP: "up",
  DOWN: "down"
} as const;

export type DatabaseConnectionStatus =
  (typeof DATABASE_CONNECTION_STATUS)[keyof typeof DATABASE_CONNECTION_STATUS];

export interface DatabaseHealth {
  status: DatabaseConnectionStatus;
}

export type DatabaseTransaction = NodePgTransaction<
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly pool: Pool;
  readonly db: NodePgDatabase<typeof schema>;

  constructor(@Inject(ConfigService) private readonly configService: ConfigService) {
    const connectionString = this.configService.getOrThrow<string>("DATABASE_URL");
    this.pool = new Pool({ connectionString });
    this.db = drizzle(this.pool, { schema });
  }

  async onModuleInit(): Promise<void> {
    await this.ping();
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }

  async ping(): Promise<DatabaseHealth> {
    await this.pool.query("select 1");

    return { status: DATABASE_CONNECTION_STATUS.UP };
  }

  async transaction<T>(callback: (tx: DatabaseTransaction) => Promise<T>): Promise<T> {
    return this.db.transaction(callback);
  }
}
