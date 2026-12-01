import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { relations } from '../../server/db/relations.ts';
import { loadSnapshot } from '../../server/db/snapshot.ts';

// The migration from one worker per workspace to a set keeps where every workspace runs.

const MIGRATIONS = join(import.meta.dirname, '../../drizzle');
/** The end of the first migration of the change's folder name. Every one before it runs first. */
const FIRST_NEW = '_workspace_workers';

let client: PGlite;

/**
 * Runs migrations in order, as boot does.
 *
 * @param folders - Their folders' names.
 */
async function migrate(folders: readonly string[]): Promise<void> {
  for (const folder of folders) {
    const sql = readFileSync(join(MIGRATIONS, folder, 'migration.sql'), 'utf8');
    for (const statement of sql.split('--> statement-breakpoint')) {
      if (statement.trim() !== '') {
        await client.exec(statement);
      }
    }
  }
}

/**
 * Inserts a row and answers its id.
 *
 * @param sql - An INSERT that returns `id`.
 * @param params - Its values.
 * @returns The id.
 */
async function insert(sql: string, params: unknown[]): Promise<string> {
  const { rows } = await client.query<{ id: string }>(`${sql} RETURNING id`, params);
  const id = rows[0]?.id;
  if (id === undefined) {
    throw new Error('Nothing was inserted.');
  }
  return id;
}

beforeAll(async () => {
  client = new PGlite('memory://');
});

afterAll(() => client.close());

describe("the move to a workspace's set of workers", () => {
  // Every migration runs, one statement at a time.
  it('keeps the worker each workspace named, and local for one that named none', { timeout: 60_000 }, async () => {
    const folders = readdirSync(MIGRATIONS).sort();
    const at = folders.findIndex((folder) => folder.endsWith(FIRST_NEW));
    expect(at).toBeGreaterThan(0);
    await migrate(folders.slice(0, at));
    const workerId = await insert("INSERT INTO workers (name, key_hash, key_prefix) VALUES ($1, 'hash', 'aiw_x')", [
      'gpu-box',
    ]);
    const onWorker = await insert('INSERT INTO workspaces (slug, name, worker_id) VALUES ($1, $1, $2)', [
      'work',
      workerId,
    ]);
    const onLocal = await insert('INSERT INTO workspaces (slug, name) VALUES ($1, $1)', ['home']);

    await migrate(folders.slice(at));

    const { workspaces } = await loadSnapshot(drizzle({ client, relations }));
    expect(workspaces.get(onWorker)?.workerIds).toEqual([workerId]);
    expect(workspaces.get(onLocal)?.workerIds).toEqual([null]);
  });
});
