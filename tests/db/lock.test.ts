import { describe, expect, it, vi } from 'vitest';
import { claimAdvisoryLock, type LockSession, type OpenLockSession } from '../../server/db/lock.ts';

/** What Postgres says to a connection it closes. */
const TERMINATED = 'terminating connection due to administrator command';

/** One Postgres server's advisory lock, shared by the sessions connected to it. */
interface FakePostgres {
  holder: FakeSession | null;
}

/** A connection to the fake server: the lock's client as `claimAdvisoryLock` uses it. */
class FakeSession implements LockSession {
  isOpen = true;
  private readonly server: FakePostgres;
  private readonly onClose: () => void;

  /**
   * Opens a connection.
   *
   * @param server - The server it connects to.
   * @param onClose - Called when it closes.
   */
  constructor(server: FakePostgres, onClose: () => void) {
    this.server = server;
    this.onClose = onClose;
  }

  tryLock = async (): Promise<boolean> => {
    const isFree = this.server.holder === null;
    if (isFree) {
      this.server.holder = this;
    }
    return isFree;
  };

  end = async (): Promise<void> => this.drop();

  /** Closes the connection, as a Postgres restart would: the lock goes with it. */
  drop(): void {
    this.isOpen = false;
    if (this.server.holder === this) {
      this.server.holder = null;
    }
    this.onClose();
  }
}

/** Opens sessions on one server, and keeps them. */
interface Opener {
  open: OpenLockSession;
  sessions: FakeSession[];
}

/**
 * Builds what opens sessions on a server.
 *
 * @param server - The server.
 * @returns The opener.
 */
function openerOn(server: FakePostgres): Opener {
  const sessions: FakeSession[] = [];
  const open: OpenLockSession = (onClose) => {
    const session = new FakeSession(server, onClose);
    sessions.push(session);
    return session;
  };
  return { open, sessions };
}

describe('claimAdvisoryLock', () => {
  const neverLost = (): void => {
    throw new Error('The lock was reported lost.');
  };

  it('takes a free lock, and lets it go on release so another process may take it', async () => {
    const server: FakePostgres = { holder: null };
    const { open, sessions } = openerOn(server);
    const claim = await claimAdvisoryLock(open, neverLost);
    expect(server.holder).toBe(sessions[0]);

    await claim.release();
    await claimAdvisoryLock(open, neverLost);
    expect(server.holder).toBe(sessions[1]);
    await claim.release();
    expect(server.holder).toBe(sessions[1]);
  });

  it('refuses a second process, and closes its connection', async () => {
    const server: FakePostgres = { holder: null };
    const { open, sessions } = openerOn(server);
    await claimAdvisoryLock(open, neverLost);
    await expect(claimAdvisoryLock(open, neverLost)).rejects.toThrow('Another ai-router is already using');
    expect(sessions[1]?.isOpen).toBe(false);
    expect(server.holder).toBe(sessions[0]);
  });

  it('reports the lock lost once when its connection closes, and leaves it free to take', async () => {
    const { open, sessions } = openerOn({ holder: null });
    const onLost = vi.fn<(error: Error) => void>();
    await claimAdvisoryLock(open, onLost);
    sessions[0]?.drop();
    sessions[0]?.drop();
    expect(onLost).toHaveBeenCalledOnce();
    expect(onLost.mock.calls[0]?.[0].message).toContain('The database lock was lost');
    await claimAdvisoryLock(open, neverLost);
  });

  it('rejects when the connection drops before the lock is held, and reports nothing lost', async () => {
    const { open, sessions } = openerOn({ holder: null });
    const failing: OpenLockSession = (onClose) => {
      const session = open(onClose);
      session.tryLock = () => {
        sessions[0]?.drop();
        return Promise.reject(new Error(TERMINATED));
      };
      return session;
    };
    await expect(claimAdvisoryLock(failing, neverLost)).rejects.toThrow(TERMINATED);
    expect(sessions[0]?.isOpen).toBe(false);
  });

  it('rejects when the connection closes as the lock is answered', async () => {
    const { open, sessions } = openerOn({ holder: null });
    const closing: OpenLockSession = (onClose) => {
      const session = open(onClose);
      session.tryLock = async () => {
        sessions[0]?.drop();
        return true;
      };
      return session;
    };
    await expect(claimAdvisoryLock(closing, neverLost)).rejects.toThrow('The database lock was lost');
  });
});
