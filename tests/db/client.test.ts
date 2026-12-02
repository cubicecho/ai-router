import { Socket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { LOCK_DEFAULTS } from '../../server/core/defaults.ts';
import { MS_PER_SECOND } from '../../server/core/wire.ts';
import { appendJson } from '../../server/db/append-json.ts';
import { type Database, openDatabase } from '../../server/db/client.ts';
import { violatedCheck, violatedUniqueIndex } from '../../server/db/errors.ts';
import { type InputMessage, RunStatus, runs } from '../../server/db/tables/runs.ts';
import { LOCAL_WORKER_NAME, workers } from '../../server/db/tables/workers.ts';
import { startWirePostgres, type WirePostgres } from '../wire-postgres.ts';

/** A query the server is told to leave unanswered. */
const HUNG_QUERY = 'select 4242';
/** Longer than the second the connection string asks for. */
const PAST_ONE_SECOND_MS = 1_500;
/** Every migration runs, over the wire. */
const MIGRATION_TIMEOUT_MS = 60_000;
/** A local port nothing listens on. */
const NOBODY = 'postgres://router:router@127.0.0.1:1/router';

describe('the database, when a connection drops', () => {
  let postgres: WirePostgres;
  const onLockLost = vi.fn<(error: Error) => void>();

  beforeAll(async () => {
    postgres = await startWirePostgres();
  });

  afterAll(async () => {
    await postgres.close();
  });

  beforeEach(() => {
    onLockLost.mockReset();
  });

  /**
   * Opens and claims a database that is closed after the test.
   *
   * @returns The database.
   */
  async function claimed(): Promise<Database> {
    const database = openDatabase(postgres.url, onLockLost);
    onTestFinished(() => database.close());
    await database.claim();
    return database;
  }

  it('carries on when an idle pool connection drops', async () => {
    const database = await claimed();
    await database.db.execute(sql`select 1`);
    postgres.dropPool();
    await vi.waitFor(() => expect(postgres.connections()).toBe(1));
    await database.db.execute(sql`select 1`);
    expect(onLockLost).not.toHaveBeenCalled();
  });

  it('fails only the query in flight on a pool connection that drops', async () => {
    const database = await claimed();
    const hung = postgres.hang(HUNG_QUERY);
    const refusal = expect(database.db.execute(sql.raw(HUNG_QUERY))).rejects.toThrow(HUNG_QUERY);
    await hung;
    postgres.dropPool();
    await refusal;
    await database.db.execute(sql`select 1`);
    expect(onLockLost).not.toHaveBeenCalled();
  });

  it('fails only the transaction in flight on a pool connection that drops', async () => {
    const database = await claimed();
    const hung = postgres.hang(HUNG_QUERY);
    const refusal = expect(database.db.transaction((tx) => tx.execute(sql.raw(HUNG_QUERY)))).rejects.toThrow();
    await hung;
    postgres.dropPool();
    await refusal;
    await database.db.execute(sql`select 1`);
    expect(onLockLost).not.toHaveBeenCalled();
  });

  it('says once that the lock is lost when its own connection drops', async () => {
    const database = await claimed();
    postgres.dropLock();
    await vi.waitFor(() => expect(postgres.connections()).toBe(0));
    await vi.waitFor(() => expect(onLockLost).toHaveBeenCalled());
    await database.db.execute(sql`select 1`);
    expect(onLockLost).toHaveBeenCalledOnce();
    expect(onLockLost.mock.calls[0]?.[0].message).toBe(
      'The database lock was lost (its connection dropped: the connection ended), so another ai-router could now use this database. Stopping rather than go on without it; starting again takes the lock again.',
    );
  });

  it('holds the lock on a connection outside the pool, with TCP keepalive on', async () => {
    const setKeepAlive = vi.spyOn(Socket.prototype, 'setKeepAlive');
    onTestFinished(() => setKeepAlive.mockRestore());
    const database = await claimed();
    await database.db.execute(sql`select 1`);
    expect(postgres.connections()).toBe(2);
    expect(setKeepAlive).toHaveBeenCalledWith(true, LOCK_DEFAULTS.keepAliveSeconds * MS_PER_SECOND);
  });

  it("keeps the lock's connection open however old or idle, whatever the connection string says", async () => {
    const database = openDatabase(`${postgres.url}?idle_timeout=1&max_lifetime=1`, onLockLost);
    onTestFinished(() => database.close());
    await database.claim();
    await sleep(PAST_ONE_SECOND_MS);
    expect(postgres.connections()).toBe(1);
    expect(onLockLost).not.toHaveBeenCalled();
  });

  it(
    'reads what a write broke, a raw query and appended JSON, as postgres-js answers them',
    async () => {
      const database = await claimed();
      await database.migrate();
      const broken = database.db.insert(workers).values({ name: LOCAL_WORKER_NAME });
      await expect(broken.catch(violatedUniqueIndex)).resolves.toBe('uq_workers_name');
      const unnamed = database.db.insert(workers).values({ name: 'keyless' });
      await expect(unnamed.catch(violatedCheck)).resolves.toBe('ck_workers_local_keyless');
      expect(await database.db.execute(sql`select 1 as one`)).toMatchObject([{ one: 1 }]);

      const question: InputMessage = { role: 'user', content: 'hello' };
      const answer: InputMessage = { role: 'tool', content: 'blue', toolCallId: 'call' };
      const run = { workspaceName: 'home', agentName: 'helper', status: RunStatus.Waiting, stream: false };
      await database.db.insert(runs).values({ ...run, input: [question] });
      const [resumed] = await database.db
        .update(runs)
        .set({ input: appendJson(runs.input, [answer]) })
        .returning();
      expect(resumed?.input).toEqual([question, answer]);
    },
    MIGRATION_TIMEOUT_MS,
  );

  it('says nothing of a lock it lets go of itself', async () => {
    const database = openDatabase(postgres.url, onLockLost);
    await database.claim();
    await database.close();
    await vi.waitFor(() => expect(postgres.connections()).toBe(0));
    expect(onLockLost).not.toHaveBeenCalled();
  });

  it('says nothing of a lock whose connection drops while it is being let go of', async () => {
    const database = openDatabase(postgres.url, onLockLost);
    await database.claim();
    const closing = database.close();
    postgres.dropLock();
    await closing;
    expect(onLockLost).not.toHaveBeenCalled();
  });

  it('refuses to claim a Postgres that is gone, and still closes', async () => {
    const database = openDatabase(NOBODY, onLockLost);
    await expect(database.claim()).rejects.toThrow('ECONNREFUSED');
    await database.close();
    expect(onLockLost).not.toHaveBeenCalled();
  });
});
