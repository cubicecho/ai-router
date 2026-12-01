/** What `pg_try_advisory_lock` is asked for: one lock per database, the same in every router. */
export const ADVISORY_LOCK_NAME = 'ai-router';

/** The connection that holds the lock: one of its own, never one from the pool. */
export interface LockSession {
  /** Takes the lock if nobody holds it. Asked once, so a connection that closed is never opened again. */
  tryLock: () => Promise<boolean>;
  /** Closes the connection, and so lets the lock go. */
  end: () => Promise<void>;
}

/**
 * Opens the connection the lock is held on.
 *
 * @param onClose - Called whenever the connection closes, whoever closed it.
 * @returns The session. It need not have connected yet.
 */
export type OpenLockSession = (onClose: () => void) => LockSession;

/** A database this process owns until it lets go. */
export interface Claim {
  /** Gives the database up. Safe to call twice. */
  release: () => Promise<void>;
}

/** The error for a lock this process held and no longer does. */
const LOCK_LOST =
  'The database lock was lost (its connection closed), so another ai-router could now use this database. Stopping rather than go on without it; starting again takes the lock again.';

/**
 * Claims a Postgres database with a session advisory lock, which lasts as long as its connection, or refuses.
 *
 * @param open - Opens the connection. Nothing else may run on it.
 * @param onLost - Called once if the connection closes while the lock is held: from then on another router may take it.
 * @returns The claim, which ends the connection.
 * @throws When another router holds the lock, or the connection fails. The connection is closed either way.
 */
export async function claimAdvisoryLock(open: OpenLockSession, onLost: (error: Error) => void): Promise<Claim> {
  let isHeld = false;
  let isClosed = false;
  let isReleasing = false;
  const session = open(() => {
    isClosed = true;
    const isUnexpected = isHeld && isReleasing === false;
    if (isUnexpected) {
      isHeld = false;
      onLost(new Error(LOCK_LOST));
    }
  });
  const release = async (): Promise<void> => {
    if (isReleasing) {
      return;
    }
    isReleasing = true;
    await session.end();
  };
  try {
    const isLocked = await session.tryLock();
    if (isLocked === false) {
      throw new Error(
        'Another ai-router is already using this database. Two routers on one database would route from different snapshots, so this one is stopping.',
      );
    }
    // It may close between the answer and here, when there was nothing to report yet.
    if (isClosed) {
      throw new Error(LOCK_LOST);
    }
  } catch (error) {
    await release().catch(() => {});
    throw error;
  }
  isHeld = true;
  return { release };
}
