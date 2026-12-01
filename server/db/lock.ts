import { errorMessage } from '../core/errors.ts';

/** What `pg_try_advisory_lock` is asked for: one lock per database, the same in every router. */
const ADVISORY_LOCK_NAME = 'ai-router';
/** Takes the lock if nobody holds it. */
const TRY_LOCK = 'select pg_try_advisory_lock(hashtext($1)) as locked';

/** The connection that holds the lock: a `pg.Client` of its own, never one from the pool. */
export interface LockSession {
  connect: () => Promise<unknown>;
  query: (text: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'end', listener: () => void): unknown;
  end: () => Promise<void>;
}

/** A database this process owns until it lets go. */
export interface Claim {
  /** Gives the database up. Safe to call twice. */
  release: () => Promise<void>;
}

/**
 * Builds the error for a lock this process held and no longer does.
 *
 * @param reason - What happened to its connection.
 * @returns The error.
 */
function lockLost(reason: string): Error {
  return new Error(
    `The database lock was lost (its connection dropped: ${reason}), so another ai-router could now use this database. Stopping rather than go on without it; starting again takes the lock again.`,
  );
}

/**
 * Claims a Postgres database with a session advisory lock, which lasts as long as its connection, or refuses.
 *
 * @param session - A connection not yet open. Nothing else may run on it.
 * @param onLost - Called once if the connection drops while the lock is held: from then on another router may take it.
 * @returns The claim, which ends the connection.
 * @throws When another router holds the lock, or the connection fails. The connection is closed either way.
 */
export async function claimAdvisoryLock(session: LockSession, onLost: (error: Error) => void): Promise<Claim> {
  let isHeld = false;
  let isReleasing = false;
  const lose = (reason: string): void => {
    const isUnexpected = isHeld && isReleasing === false;
    if (isUnexpected) {
      isHeld = false;
      onLost(lockLost(reason));
    }
  };
  // Before the lock is held, a failing query rejects on its own; this listener also stops an unhandled 'error'.
  session.on('error', (error) => lose(errorMessage(error)));
  session.on('end', () => lose('the connection ended'));
  const release = async (): Promise<void> => {
    if (isReleasing) {
      return;
    }
    isReleasing = true;
    await session.end();
  };
  try {
    await session.connect();
    const { rows } = await session.query(TRY_LOCK, [ADVISORY_LOCK_NAME]);
    const isLocked = rows[0]?.locked === true;
    if (isLocked === false) {
      throw new Error(
        'Another ai-router is already using this database. Two routers on one database would route from different snapshots, so this one is stopping.',
      );
    }
  } catch (error) {
    await release().catch(() => {});
    throw error;
  }
  isHeld = true;
  return { release };
}
