import { EventEmitter } from 'node:events';
import type { LockSession } from '@cubicecho/server-kit/lock';
import type postgres from 'postgres';

/** What the advisory lock is on: Postgres hashes the name. The same in every version, or two would run side by side. */
export const ADVISORY_LOCK_KEY = 'ai-router';

/**
 * Lets a postgres-js client hold server-kit's lock, which takes a `pg.Client`.
 *
 * @param open - Opens the client, which must call `onClose` whenever its connection closes. Nothing else runs on it.
 * @param closeTimeoutSeconds - How long `end` waits for a query in flight before cancelling it.
 * @returns The session, not yet connected.
 *
 * @remarks
 * postgres-js says only that a connection closed, never why, so the session ends with no error.
 */
export function postgresJsLockSession(
  open: (onClose: () => void) => postgres.Sql,
  closeTimeoutSeconds: number,
): LockSession {
  const events = new EventEmitter();
  const client = open(() => events.emit('end'));
  const session = {
    // postgres-js opens a connection for its first query.
    connect: () => client`select 1`,
    query: async (text: string, values: unknown[]) => ({ rows: [...(await client.unsafe(text, values as never[]))] }),
    on: (event: 'error' | 'end', listener: (error: Error) => void) => events.on(event, listener),
    end: () => client.end({ timeout: closeTimeoutSeconds }),
  };
  return session as LockSession;
}
