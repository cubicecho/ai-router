import type { Server } from 'node:net';
import { PGlite } from '@electric-sql/pglite';
import { getTableName, is, sql, Table } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { MIGRATIONS } from '../server/db/client.ts';
import { relations } from '../server/db/relations.ts';
import * as dbSchema from '../server/db/schema.ts';
import { createSecretBox, type SecretBox } from '../server/secrets/secret-box.ts';

/** A database over PGlite in memory, as every test uses. */
export type TestDb = ReturnType<typeof drizzle<typeof relations>>;

/** A sealing key long enough for `AI_ROUTER_SECRET_KEY`. A fixture, not a setting. */
export const TEST_SECRET_KEY = 'test-sealing-key-0123456789abcdef';

/** Every table in the schema, quoted for a statement that names them all. */
const TABLE_LIST = Object.values(dbSchema)
  .flatMap((value) => (is(value, Table) ? [`"${getTableName(value)}"`] : []))
  .join(', ');

/**
 * Builds a fresh in-memory Postgres with the real migrations applied.
 *
 * @returns The database. A file makes one in `beforeAll`, empties it with `resetTestDb`, and closes it in `afterAll`.
 */
export async function createTestDb(): Promise<TestDb> {
  const db = drizzle({ client: new PGlite('memory://'), relations });
  await migrate(db, MIGRATIONS);
  return db;
}

/**
 * Empties every table, so the next test starts from a freshly migrated database.
 *
 * @param db - A database from `createTestDb`.
 */
export async function resetTestDb(db: TestDb): Promise<void> {
  await db.execute(sql.raw(`TRUNCATE TABLE ${TABLE_LIST} RESTART IDENTITY CASCADE`));
}

/**
 * Shuts a test database down. One left open holds its whole Postgres in memory until the worker exits.
 *
 * @param db - A database from `createTestDb`.
 */
export async function closeTestDb(db: TestDb): Promise<void> {
  await db.$client.close();
}

/**
 * A secret box over the test key.
 *
 * @returns The box.
 */
export function createTestBox(): SecretBox {
  return createSecretBox(TEST_SECRET_KEY);
}

/**
 * Reads the port a test server was given.
 *
 * @param server - A server listening on port 0.
 * @returns The port the OS picked.
 * @throws If the server is not listening on a TCP port.
 */
export function portOf(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('The test server is not listening on a TCP port.');
  }
  return address.port;
}
