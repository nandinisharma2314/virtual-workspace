import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type QueryResultRow } from 'pg';
import * as schema from './schema.js';
import { PG_SESSION_OPTIONS } from './pg-options.js';

export type Database = NodePgDatabase<typeof schema>;
/** The handle passed to `db.transaction(...)` callbacks. */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** Either the root database or an open transaction. */
export type DbExecutor = Database | Transaction;

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly pool: Pool;
  readonly db: Database;

  constructor() {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL environment variable is required');
    }

    this.pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      options: PG_SESSION_OPTIONS,
      connectionTimeoutMillis: 5_000,
    });

    this.pool.on('error', (error) => {
      this.logger.error('Idle database connection failed', error.stack);
    });
    this.db = drizzle(this.pool, { schema });
  }

  // A client-side timeout still fires when a PostgreSQL response cannot reach us.
  async queryWithDeadline<Row extends QueryResultRow>(query: {
    sql: string;
    params: unknown[];
  }) {
    const config = {
      text: query.sql,
      values: query.params,
      query_timeout: 5_000,
    };
    const result = await this.pool.query<Row>(config);
    return result.rows;
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
