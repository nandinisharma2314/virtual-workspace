import 'dotenv/config';
import * as path from 'path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { PG_SESSION_OPTIONS } from './pg-options.js';

/**
 * Applies pending SQL migrations from ./drizzle. Used by the Docker image before the API starts
 * (`npm run migrate:prod` locally). Set SKIP_MIGRATIONS=true for databases managed with `drizzle-kit push`.
 */
async function run() {
  if (process.env.SKIP_MIGRATIONS === 'true') {
    console.log('SKIP_MIGRATIONS=true, not applying migrations');
    return;
  }
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  const migrationsFolder =
    process.env.MIGRATIONS_DIR ||
    path.resolve(__dirname, '..', '..', 'drizzle');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    options: PG_SESSION_OPTIONS,
  });
  try {
    await migrate(drizzle(pool), { migrationsFolder });
    console.log(`Database migrations applied from ${migrationsFolder}`);
  } finally {
    await pool.end();
  }
}

run().catch((err) => {
  console.error('Database migration failed:', err);
  process.exit(1);
});
