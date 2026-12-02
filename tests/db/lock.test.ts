import { DatabaseLockError, DatabaseLockErrorCode, holdPostgresLock } from '@cubicecho/server-kit/lock';
import type postgres from 'postgres';
import { describe, expect, it, vi } from 'vitest';
import { ADVISORY_LOCK_KEY, postgresJsLockSession } from '../../server/db/lock.ts';

/** What the stand-in answers: the lock's own query, or anything else. */
interface Answers {
  locked: boolean;
}

/** A postgres-js client as the adapter uses it, with the close it was told to report. */
interface StandIn {
  client: postgres.Sql;
  close: () => void;
  queries: string[];
  ended: () => boolean;
}

/**
 * Builds a stand-in for a postgres-js client.
 *
 * @param answers - Whether the lock is free.
 * @param onClose - The close callback the adapter passed.
 * @returns The stand-in.
 */
function standIn(answers: Answers, onClose: () => void): StandIn {
  const queries: string[] = [];
  let isEnded = false;
  const tagged = async () => [{ one: 1 }];
  const unsafe = async (text: string) => {
    queries.push(text);
    return text.includes('pg_try_advisory_lock') ? [{ locked: answers.locked }] : [{ pid: 42, address: '10.0.0.9' }];
  };
  const end = async () => {
    isEnded = true;
    onClose();
  };
  const client = Object.assign(tagged, { unsafe, end }) as unknown as postgres.Sql;
  return { client, close: onClose, queries, ended: () => isEnded };
}

/**
 * Opens a session on a stand-in.
 *
 * @param answers - Whether the lock is free.
 * @returns The session, and the stand-in once the adapter has opened it.
 */
function sessionOn(answers: Answers) {
  let opened: StandIn | undefined;
  const session = postgresJsLockSession((onClose) => {
    opened = standIn(answers, onClose);
    return opened.client;
  }, 1);
  return { session, opened: () => opened as StandIn };
}

describe("postgresJsLockSession, under server-kit's lock", () => {
  const options = { app: 'ai-router', key: ADVISORY_LOCK_KEY, waitMs: 0, log: () => {} };

  it('takes a free lock, and lets it go by ending the client without reporting it lost', async () => {
    const { session, opened } = sessionOn({ locked: true });
    const onLost = vi.fn();
    const release = await holdPostgresLock(session, { ...options, onLost });
    expect(opened().queries).toEqual(['select pg_try_advisory_lock(hashtext($1)::bigint) as locked']);
    await release();
    expect(opened().ended()).toBe(true);
    expect(onLost).not.toHaveBeenCalled();
  });

  it('refuses a held lock, names its holder, and closes the client', async () => {
    const { session, opened } = sessionOn({ locked: false });
    const refusal = holdPostgresLock(session, { ...options, onLost: vi.fn() });
    await expect(refusal).rejects.toThrow(DatabaseLockError);
    await expect(refusal).rejects.toMatchObject({
      code: DatabaseLockErrorCode.InUse,
      message: expect.stringContaining('Postgres process 42, connected from 10.0.0.9'),
    });
    expect(opened().ended()).toBe(true);
  });

  it('reports the lock lost once when the client says its connection closed', async () => {
    const { session, opened } = sessionOn({ locked: true });
    const onLost = vi.fn();
    await holdPostgresLock(session, { ...options, onLost });
    opened().close();
    opened().close();
    expect(onLost).toHaveBeenCalledOnce();
    expect(onLost.mock.calls[0]?.[0]).toMatchObject({ code: DatabaseLockErrorCode.Lost });
  });
});
