import type { McpPool, McpStatus } from '@cubicecho/agent-mcp-pool';
import { ServerState } from '../servers/vocabulary.ts';

/** What a server is doing in the app's pool, as `Server.runtime` serves it. Counts are since the app started. */
export interface ServerRuntime {
  state: ServerState;
  /** A command's child's pid while it runs. Null for a url server, and while stopped. */
  pid: number | null;
  /** When the running connection became ready, ISO 8601. Null while not running. */
  startedAt: string | null;
  /** The end of the last error: the child's stderr, or why connecting failed. Null when none since a restart. */
  lastError: string | null;
  /** The tools it offers, or offered last while stopped. */
  toolCount: number;
  /** How many tool calls were sent to it. */
  callCount: number;
  /** When the last of them was sent, ISO 8601. Null before the first. */
  lastCallAt: string | null;
}

/** Reads the servers' runtime and restarts one: what GraphQL is given of the tools door's pool. */
export interface ServerRuntimes {
  /**
   * Reads one server's runtime.
   *
   * @returns It, `stopped` with nothing counted for a server the pool has not met.
   */
  runtimeOf(serverId: string): ServerRuntime;
  /**
   * Closes the server's pooled connection and child, so the next request that needs it starts it fresh.
   *
   * @returns Its runtime after the close.
   */
  restart(serverId: string): Promise<ServerRuntime>;
}

/** What the pool answers about one server, as a state. */
const STATE_OF: Readonly<Record<McpStatus, ServerState>> = Object.freeze({
  disabled: ServerState.Stopped,
  idle: ServerState.Stopped,
  connecting: ServerState.Starting,
  ready: ServerState.Running,
  error: ServerState.Error,
});

/** What the app counts of a server, beside what the pool keeps. */
interface Counted {
  callCount: number;
  lastCallAt: string | null;
  lastError: string | null;
}

/** The part of the pool the runtimes read: its state, its events, and stopping one server. */
export type RuntimePool = Pick<McpPool, 'state' | 'stop' | 'onEvent'>;

/**
 * Counts each server's calls and keeps its last error, over the pool's events, and reads the rest from the pool.
 *
 * @param pool - The tools door's pool.
 * @param errorChars - How much of an error to keep, from its end.
 * @param now - The clock a call's time is read from.
 * @returns The runtimes.
 */
export function createServerRuntimes(
  pool: RuntimePool,
  errorChars: number,
  now: () => Date = () => new Date(),
): ServerRuntimes {
  const counted = new Map<string, Counted>();
  /**
   * Finds a server's counts, starting them the first time.
   *
   * @param serverId - The server.
   * @returns Its counts, to update in place.
   */
  const countsOf = (serverId: string): Counted => {
    const known = counted.get(serverId);
    if (known !== undefined) {
      return known;
    }
    const fresh: Counted = { callCount: 0, lastCallAt: null, lastError: null };
    counted.set(serverId, fresh);
    return fresh;
  };
  const tailOf = (error: string): string => error.slice(-errorChars);

  pool.onEvent((event) => {
    if (event.type === 'call' && event.serverId !== undefined && event.cached !== true) {
      const counts = countsOf(event.serverId);
      counts.callCount += 1;
      counts.lastCallAt = now().toISOString();
    } else if (event.type === 'connect-failed') {
      countsOf(event.serverId).lastError = tailOf(event.error);
    } else if (event.type === 'close' && event.error !== undefined) {
      countsOf(event.serverId).lastError = tailOf(event.error);
    }
  });

  const runtimeOf = (serverId: string): ServerRuntime => {
    const found = pool.state().find(({ id }) => id === serverId);
    const counts = counted.get(serverId);
    const current = found?.error === undefined || found.error === '' ? null : tailOf(found.error);
    const state = found === undefined ? ServerState.Stopped : STATE_OF[found.status];
    const isRunning = state === ServerState.Running;
    return {
      state,
      pid: isRunning ? (found?.pid ?? null) : null,
      startedAt: isRunning ? (found?.startedAt ?? null) : null,
      lastError: current ?? counts?.lastError ?? null,
      toolCount: found?.tools.length ?? 0,
      callCount: counts?.callCount ?? 0,
      lastCallAt: counts?.lastCallAt ?? null,
    };
  };

  return {
    runtimeOf,
    restart: async (serverId) => {
      await pool.stop(serverId);
      const counts = counted.get(serverId);
      if (counts !== undefined) {
        counts.lastError = null;
      }
      return runtimeOf(serverId);
    },
  };
}
