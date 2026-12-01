import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { relations } from '../../server/db/relations.ts';
import { readPairedOidc, savePairedOidc } from '../../server/sso/settings.ts';

// The migration to server-kit's columns keeps the two singletons' rows and every run event.

const MIGRATIONS = join(import.meta.dirname, '../../drizzle');
/** The end of the migration's folder name. Every one before it runs first. */
const NEW = '_kit_columns';
/** What a UUIDv7 looks like as text. */
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/;
const RUN_ID = '3f0e9f0a-0000-4000-8000-000000000001';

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

beforeAll(async () => {
  client = new PGlite('memory://');
});

afterAll(() => client.close());

describe("the move to server-kit's columns", () => {
  // Every migration runs, one statement at a time.
  it('keeps the settings, the pairing and the events, under ids of their own', { timeout: 60_000 }, async () => {
    const folders = readdirSync(MIGRATIONS).sort();
    const at = folders.findIndex((folder) => folder.endsWith(NEW));
    expect(at).toBeGreaterThan(0);
    await migrate(folders.slice(0, at));
    await client.exec(`INSERT INTO settings (values) VALUES ('{"unlistedFields":"ignore"}')`);
    await client.exec(
      `INSERT INTO oidc_settings (issuer, client_id, name) VALUES ('https://idp.example', 'router', 'Example')`,
    );
    await client.exec(
      `INSERT INTO runs (id, workspace_name, agent_name, status, stream) VALUES ('${RUN_ID}', 'home', 'helper', 'completed', false)`,
    );
    await client.exec(
      `INSERT INTO run_events (run_id, seq, kind, event) VALUES ('${RUN_ID}', 1, 'start', '{}'), ('${RUN_ID}', 2, 'done', '{}')`,
    );

    await migrate(folders.slice(at));

    const { rows: settings } = await client.query<{ id: string; values: unknown }>('SELECT id, values FROM settings');
    expect(settings).toEqual([{ id: expect.stringMatching(UUID_V7), values: { unlistedFields: 'ignore' } }]);
    const { rows: events } = await client.query<{ id: string; seq: number }>(
      'SELECT id, seq FROM run_events ORDER BY seq',
    );
    expect(events.map(({ seq }) => seq)).toEqual([1, 2]);
    expect(new Set(events.map(({ id }) => id)).size).toBe(2);

    const db = drizzle({ client, relations });
    const paired = await readPairedOidc(db);
    expect(paired).toMatchObject({ issuer: 'https://idp.example', clientId: 'router' });
    // Pairing again replaces the row that was there, and a second is refused.
    await savePairedOidc(db, { ...paired, clientId: 'again' } as NonNullable<typeof paired>);
    expect(await readPairedOidc(db)).toMatchObject({ clientId: 'again' });
    const second = client.exec(
      `INSERT INTO oidc_settings (issuer, client_id, name) VALUES ('https://b.example', 'b', 'B')`,
    );
    await expect(second).rejects.toThrow('uq_oidc_settings_singleton');
    const repeated = client.exec(
      `INSERT INTO run_events (run_id, seq, kind, event) VALUES ('${RUN_ID}', 2, 'done', '{}')`,
    );
    await expect(repeated).rejects.toThrow('uq_run_events_run_id_seq');
  });
});
