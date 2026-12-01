import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import pg from 'pg';
import { databaseUrl, isProduction, ROOT } from '../core/config.ts';
import { DATABASE_DEFAULTS } from '../core/defaults.ts';
import { errorMessage } from '../core/errors.ts';
import { requiresSsl } from '../core/hosts.ts';
import { type Claim, claimAdvisoryLock } from './lock.ts';
import { relations } from './relations.ts';

/** Where drizzle-kit writes the migrations, committed. */
const MIGRATIONS_FOLDER = path.join(ROOT, 'drizzle');

/** The Drizzle client. node-postgres in the router; tests pass PGlite, which runs the same SQL. */
export type DB = PgAsyncDatabase<PgQueryResultHKT, typeof relations>;
/** The transaction a write and its checks run in. */
export type Transaction = Parameters<Parameters<DB['transaction']>[0]>[0];

/** The router's Postgres, and what boot and shutdown do with it. */
export interface Database {
  db: DB;
  /** Where it is, for the boot log, with no password in it. */
  location: string;
  /** Applies the committed migrations. */
  migrate: () => Promise<void>;
  /** Makes this process the database's only router, or throws. */
  claim: () => Promise<void>;
  /** Closes the pool and releases the claim, after the server has drained. */
  close: () => Promise<void>;
}

/**
 * Stops the process when the database lock is lost.
 *
 * @param error - What happened to the lock.
 * @returns Never.
 *
 * @remarks
 * A clean stop would go on writing while another router may claim the database. Exiting non-zero lets a container
 * restart and take the lock again, and that boot marks the runs this cuts off as failed.
 */
function exitOnLockLost(error: Error): never {
  console.error(`[db] ${error.message}`);
  process.exit(1);
}

/**
 * Opens the router's Postgres. Nothing connects until the first query.
 *
 * @param [connectionString] - A postgres:// URL; preflight has checked `DATABASE_URL` is one.
 * @param [onLockLost] - Called once if the claim's connection drops: from then on another router may claim it.
 * @returns The database, not yet claimed or migrated.
 */
export function openDatabase(
  connectionString = databaseUrl(),
  onLockLost: (error: Error) => void = exitOnLockLost,
): Database {
  const mustForceSsl = isProduction() && requiresSsl(connectionString);
  const connection = { connectionString, ...(mustForceSsl ? { ssl: true } : {}) };
  const pool = new pg.Pool(connection);
  // The pool has already let go of a connection that drops while idle, and opens another for the next query.
  pool.on('error', (error) => console.warn(`[db] an idle connection dropped: ${errorMessage(error)}`));
  const db = drizzle({ client: pool, relations });
  const url = new URL(connectionString);
  let claim: Claim | null = null;
  return {
    db,
    location: `postgres ${url.hostname}${url.pathname}`,
    migrate: async () => {
      await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    },
    claim: async () => {
      const session = new pg.Client({
        ...connection,
        keepAlive: true,
        keepAliveInitialDelayMillis: DATABASE_DEFAULTS.lockKeepAliveDelayMs,
      });
      claim = await claimAdvisoryLock(session, onLockLost);
    },
    close: async () => {
      // The pool first, so the last write is in before another router may claim the database.
      await pool.end();
      await claim?.release();
    },
  };
}
