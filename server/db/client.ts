import path from 'node:path';
import { connectionOptions, prepareDatabase } from '@cubicecho/server-kit/db';
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { ROOT } from '../config.ts';
import { POOL_DEFAULTS } from '../defaults.ts';
import { relations } from './relations.ts';

/** The Drizzle client the app reads and writes through. Tests pass PGlite, which runs the same SQL. */
export type DB = PgAsyncDatabase<PgQueryResultHKT, typeof relations>;
/** The transaction a write and its checks run in. */
export type Transaction = Parameters<Parameters<DB['transaction']>[0]>[0];

/** Where the migrations are, and the table that records which ran. */
export const MIGRATIONS = Object.freeze({
  migrationsFolder: path.join(ROOT, 'drizzle'),
  migrationsTable: '__ai_router_migrations',
});

/** The app's Postgres, and what boot and shutdown do with it. */
export interface Database {
  db: DB;
  /** Where it is, for the boot log, with no password in it. */
  location: string;
  /** Waits for Postgres, creates the database when it is missing, and refuses a server it can't run on. */
  prepare: () => Promise<void>;
  /** Applies the migrations. */
  migrate: () => Promise<void>;
  /** Closes the pool. */
  close: () => Promise<void>;
}

/**
 * Opens the app's Postgres. Nothing connects until the first query.
 *
 * @param connectionString - A postgres:// URL.
 * @param isProduction - Whether to force TLS to a host that is not private.
 * @returns The database, not yet prepared or migrated.
 */
export function openDatabase(connectionString: string, isProduction: boolean): Database {
  const client = drizzle({
    connection: { url: connectionString, ...connectionOptions(connectionString, isProduction) },
    relations,
  });
  const url = new URL(connectionString);
  return {
    db: client,
    location: `postgres ${url.hostname}${url.pathname}`,
    prepare: () => prepareDatabase(client, { url: connectionString, isProduction }),
    migrate: async () => {
      // Without `init`, the migrator answers nothing: its failure response is only for `drizzle-kit pull --init`.
      await migrate(client, MIGRATIONS);
    },
    close: () => client.$client.end({ timeout: POOL_DEFAULTS.closeTimeoutSeconds }),
  };
}
