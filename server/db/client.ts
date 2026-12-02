import path from 'node:path';
import { connectionOptions, type OpenAdmin } from '@cubicecho/server-kit/db';
import { holdPostgresLock, type LockSession, type ReleaseLock } from '@cubicecho/server-kit/lock';
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { databaseUrl, isProduction, ROOT } from '../core/config.ts';
import { LOCK_DEFAULTS, POOL_DEFAULTS } from '../core/defaults.ts';
import { ADVISORY_LOCK_KEY, postgresJsLockSession } from './lock.ts';
import { relations } from './relations.ts';

/** Where drizzle-kit writes the migrations, committed. */
const MIGRATIONS_FOLDER = path.join(ROOT, 'drizzle');

/** The Drizzle client. postgres-js in the router; tests pass PGlite, which runs the same SQL. */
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
 * Reads the options every connection is opened with.
 *
 * @param url - The connection string.
 * @returns server-kit's options, but a forced TLS checks the server's certificate, as it always has here.
 */
function clientOptions(url: string): postgres.Options<Record<string, never>> {
  const { ssl, ...options } = connectionOptions(url, isProduction());
  return { ...options, ...(ssl === undefined ? {} : { ssl: true }) };
}

/**
 * Opens the maintenance connection boot creates a missing database on.
 *
 * @param url - The maintenance database's connection string.
 * @returns A client the caller ends.
 */
export const openAdmin: OpenAdmin = (url) => postgres(url, { max: 1, ...clientOptions(url) });

/**
 * Opens the connection that holds the lock.
 *
 * @param url - The connection string.
 * @returns The session, not yet connected.
 */
function lockSessionOn(url: string): LockSession {
  const open = (onClose: () => void) =>
    postgres(url, {
      ...clientOptions(url),
      max: 1,
      // Neither may be left to a default or to the connection string: closing an old or idle connection drops the lock.
      idle_timeout: 0,
      max_lifetime: 0,
      keep_alive: LOCK_DEFAULTS.keepAliveSeconds,
      // Nothing but the lock's own queries run on it.
      fetch_types: false,
      onclose: onClose,
    });
  return postgresJsLockSession(open, POOL_DEFAULTS.closeTimeoutSeconds);
}

/**
 * Opens the router's Postgres. Nothing connects until the first query.
 *
 * @param [connectionString] - A postgres:// URL; preflight has checked `DATABASE_URL` is one.
 * @param [onLockLost] - Called once if the claim's connection closes: from then on another router may claim it.
 * @returns The database, not yet claimed or migrated.
 *
 * @remarks
 * The pool needs no listener for a connection that drops: postgres-js fails what was running on it and opens another
 * for the next query.
 */
export function openDatabase(
  connectionString = databaseUrl(),
  onLockLost: (error: Error) => void = exitOnLockLost,
): Database {
  const client = postgres(connectionString, clientOptions(connectionString));
  const db = drizzle({ client, relations });
  const url = new URL(connectionString);
  let release: ReleaseLock | null = null;
  return {
    db,
    location: `postgres ${url.hostname}${url.pathname}`,
    migrate: async () => {
      await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    },
    claim: async () => {
      release = await holdPostgresLock(lockSessionOn(connectionString), {
        app: 'ai-router',
        key: ADVISORY_LOCK_KEY,
        advice: 'Two routers on one database would route from different snapshots. Stop the other one first.',
        onLost: onLockLost,
      });
    },
    close: async () => {
      // The pool first, so the last write is in before another router may claim the database.
      await client.end({ timeout: POOL_DEFAULTS.closeTimeoutSeconds });
      await release?.();
    },
  };
}
