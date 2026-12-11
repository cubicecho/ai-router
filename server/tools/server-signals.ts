import { LOG_LEVELS, type LoggingLevel, type McpPool, type McpServerState } from '@cubicecho/agent-mcp-pool';
import { ProtocolEra } from '@cubicecho/mcp-host';
import { z } from 'zod';
import { serverOfKey } from './session-handles.ts';

// What a workspace's servers tell the door unasked, and what the door asks of them on its clients' behalf: their list
// changes, log lines and resource updates come in through the pool, and resource subscriptions and log levels go out
// through it. A subscription is reference-counted per server and URI: the first holder subscribes downstream, the last
// one to let go unsubscribes. A holder is one client: a 2025-era session, or one 2026-07-28 listen stream.

/** A list a server can say has changed. */
export const ListKind = { Tools: 'tools', Prompts: 'prompts', Resources: 'resources' } as const;
export type ListKind = (typeof ListKind)[keyof typeof ListKind];

/** A server's log line, as `notifications/message` carries it. */
export interface LogMessage {
  level: LoggingLevel;
  logger?: string;
  data: unknown;
}

/** What a server told the door, or what changed in the servers' rows. Server ids are the servers' own, never a handle's. */
export type ServerSignal =
  | { kind: 'list-changed'; serverId: string; list: ListKind }
  | { kind: 'log'; serverId: string; message: LogMessage }
  | { kind: 'resource-updated'; serverId: string; uri: string }
  | { kind: 'rows-changed'; serverIds: readonly string[]; workspaceIds: readonly string[] };

/** Servers' rows, or workspaces' links to servers, that a write changed. */
export interface RowsChanged {
  serverIds?: readonly string[];
  workspaceIds?: readonly string[];
}

/** The servers' notifications, and the subscriptions and log levels the door holds on them. */
export interface ServerSignals {
  /**
   * Hears every signal.
   *
   * @returns Stops hearing.
   */
  listen(listener: (signal: ServerSignal) => void): () => void;
  /**
   * Subscribes a holder to one of a server's resources, subscribing downstream when it is the first. A server the pool
   * doesn't run is skipped.
   *
   * @throws When the server refuses the subscription; the holder then doesn't hold it.
   */
  subscribe(holder: string, serverId: string, uri: string): Promise<void>;
  /** Lets go of one subscription, unsubscribing downstream when the holder was the last. */
  unsubscribe(holder: string, serverId: string, uri: string): Promise<void>;
  /**
   * Sets the level a holder wants logs at from some servers. Each server that takes a level (one on the 2025
   * protocol that declared `logging`) is sent the most verbose level any holder wants of it.
   */
  setLevel(holder: string, serverIds: readonly string[], level: LoggingLevel): Promise<void>;
  /** Lets go of everything a holder holds, as when its client goes. */
  release(holder: string): Promise<void>;
  /** Tells the listeners that servers' rows or workspaces' links changed, once the write has committed. */
  rowsChanged(changed: RowsChanged): void;
}

/** The part of the pool signals use. */
export type SignalPool = Pick<McpPool, 'state' | 'use' | 'onEvent' | 'onNotification'>;

/** A downstream subscription to one resource, and who holds it. */
interface Subscription {
  holders: Set<string>;
  /** Set while the first subscribe is on its way, which a connect it causes must not send again. */
  isPending: boolean;
  /** Closes the listen stream it is on, for a server on the 2026-07-28 protocol. */
  close?: () => Promise<void>;
}

/** The list each `list_changed` method names. Tools come from the pool's own re-list instead (`tools-changed`). */
const LIST_OF_METHOD: Readonly<Record<string, ListKind>> = Object.freeze({
  'notifications/prompts/list_changed': ListKind.Prompts,
  'notifications/resources/list_changed': ListKind.Resources,
});
const LOG_METHOD = 'notifications/message';
const UPDATED_METHOD = 'notifications/resources/updated';

const logSchema = z.object({ level: z.enum(LOG_LEVELS), logger: z.string().optional(), data: z.unknown() });
const updatedSchema = z.object({ uri: z.string() });

/**
 * How verbose a level is: the lower, the more a server sends.
 *
 * @param level - The level.
 * @returns Its place among the levels, debug first.
 */
export function severityOf(level: LoggingLevel): number {
  return LOG_LEVELS.indexOf(level);
}

/**
 * Logs a downstream request that failed, so the rest still go on.
 *
 * @param what - What was asked.
 * @returns The handler.
 */
const logFailure =
  (what: string) =>
  (error: unknown): void => {
    console.error(`[tools] ${what} failed:`, error instanceof Error ? error.message : error);
  };

/**
 * Builds the signals over the door's pool.
 *
 * @param pool - The pool of every server.
 * @returns The signals.
 */
export function createServerSignals(pool: SignalPool): ServerSignals {
  const listeners = new Set<(signal: ServerSignal) => void>();
  /** Each server's subscriptions, by the URI as the server knows it. */
  const subscriptions = new Map<string, Map<string, Subscription>>();
  /** The level each holder wants, and of which servers. */
  const levels = new Map<string, { level: LoggingLevel; serverIds: ReadonlySet<string> }>();
  /** The level last sent to each server. */
  const sentLevels = new Map<string, LoggingLevel>();

  const emit = (signal: ServerSignal): void => {
    for (const listener of listeners) {
      try {
        listener(signal);
      } catch (error) {
        logFailure('a notification listener')(error);
      }
    }
  };

  const stateOf = (serverId: string): McpServerState | undefined => pool.state().find(({ id }) => id === serverId);

  /**
   * Subscribes downstream: `resources/subscribe` on the 2025 protocol, a listen stream for the URI on 2026-07-28.
   *
   * @param serverId - The server.
   * @param uri - The URI as it knows it.
   * @param subscription - Where a listen stream's close is kept.
   */
  const subscribeDownstream = async (serverId: string, uri: string, subscription: Subscription): Promise<void> => {
    await pool.use(serverId, async (client) => {
      if (stateOf(serverId)?.era === ProtocolEra.Modern) {
        const stream = await client.listen({ resourceSubscriptions: [uri] });
        subscription.close = () => stream.close();
        return;
      }
      await client.subscribeResource({ uri });
    });
  };

  /**
   * Unsubscribes downstream, after the last holder let go.
   *
   * @param serverId - The server.
   * @param uri - The URI as it knows it.
   * @param subscription - The subscription let go of.
   */
  const unsubscribeDownstream = async (serverId: string, uri: string, subscription: Subscription): Promise<void> => {
    if (subscription.close !== undefined) {
      await subscription.close();
      return;
    }
    const isLive = stateOf(serverId)?.status === 'ready';
    if (isLive) {
      await pool.use(serverId, (client) => client.unsubscribeResource({ uri }));
    }
  };

  /**
   * Sends a server the most verbose level any holder wants of it, when that differs from what it was sent last.
   *
   * @param serverId - The server.
   * @param isReconnect - Whether the server just connected, and so has none of what it was sent before.
   */
  const sendLevel = async (serverId: string, isReconnect = false): Promise<void> => {
    const state = stateOf(serverId);
    const takesLevel = state?.era === ProtocolEra.Legacy && state.capabilities?.logging !== undefined;
    if (!takesLevel) {
      return;
    }
    const wanted = [...levels.values()]
      .filter(({ serverIds }) => serverIds.has(serverId))
      .map(({ level }) => level)
      .sort((a, b) => severityOf(a) - severityOf(b));
    const [level] = wanted;
    const isUnchanged = level === undefined || (!isReconnect && sentLevels.get(serverId) === level);
    if (isUnchanged) {
      return;
    }
    sentLevels.set(serverId, level);
    await pool.use(serverId, (client) => client.setLoggingLevel(level));
  };

  /**
   * Subscribes again and sends the level again on a server that just connected: both end with a connection.
   *
   * @param serverId - The server.
   */
  const restore = (serverId: string): void => {
    for (const [uri, subscription] of subscriptions.get(serverId) ?? []) {
      if (subscription.isPending) {
        continue;
      }
      subscription.close = undefined;
      subscribeDownstream(serverId, uri, subscription).catch(logFailure(`subscribing again to ${uri}`));
    }
    sendLevel(serverId, true).catch(logFailure('setting the log level again'));
  };

  pool.onEvent((event) => {
    const isShared =
      'serverId' in event && event.serverId !== undefined && serverOfKey(event.serverId) === event.serverId;
    if (!isShared) {
      return;
    }
    if (event.type === 'tools-changed') {
      emit({ kind: 'list-changed', serverId: event.serverId, list: ListKind.Tools });
    } else if (event.type === 'connect') {
      restore(event.serverId);
    }
  });

  pool.onNotification((key, notification) => {
    const serverId = serverOfKey(key);
    const isShared = serverId === key;
    const list = LIST_OF_METHOD[notification.method];
    if (list !== undefined && isShared) {
      emit({ kind: 'list-changed', serverId, list });
      return;
    }
    if (notification.method === UPDATED_METHOD && isShared) {
      const parsed = updatedSchema.safeParse(notification.params);
      if (parsed.success) {
        emit({ kind: 'resource-updated', serverId, uri: parsed.data.uri });
      }
      return;
    }
    if (notification.method === LOG_METHOD) {
      const parsed = logSchema.safeParse(notification.params);
      if (parsed.success) {
        const { level, logger, data } = parsed.data;
        emit({ kind: 'log', serverId, message: { level, data, ...(logger === undefined ? {} : { logger }) } });
      }
    }
  });

  /**
   * Lets go of one holder's subscription.
   *
   * @param holder - The holder.
   * @param serverId - The server.
   * @param uri - The URI as it knows it.
   */
  const letGo = async (holder: string, serverId: string, uri: string): Promise<void> => {
    const ofServer = subscriptions.get(serverId);
    const subscription = ofServer?.get(uri);
    if (ofServer === undefined || subscription === undefined || !subscription.holders.delete(holder)) {
      return;
    }
    if (subscription.holders.size > 0) {
      return;
    }
    ofServer.delete(uri);
    if (ofServer.size === 0) {
      subscriptions.delete(serverId);
    }
    await unsubscribeDownstream(serverId, uri, subscription).catch(logFailure(`unsubscribing from ${uri}`));
  };

  return {
    listen: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    subscribe: async (holder, serverId, uri) => {
      if (stateOf(serverId) === undefined) {
        return;
      }
      const ofServer = subscriptions.get(serverId) ?? new Map<string, Subscription>();
      subscriptions.set(serverId, ofServer);
      const held = ofServer.get(uri);
      if (held !== undefined) {
        held.holders.add(holder);
        return;
      }
      const subscription: Subscription = { holders: new Set([holder]), isPending: true };
      ofServer.set(uri, subscription);
      try {
        await subscribeDownstream(serverId, uri, subscription);
        subscription.isPending = false;
      } catch (error) {
        subscription.holders.delete(holder);
        if (subscription.holders.size === 0) {
          ofServer.delete(uri);
        }
        throw error;
      }
    },

    unsubscribe: (holder, serverId, uri) => letGo(holder, serverId, uri),

    setLevel: async (holder, serverIds, level) => {
      const known = serverIds.filter((serverId) => stateOf(serverId) !== undefined);
      levels.set(holder, { level, serverIds: new Set(known) });
      await Promise.all(known.map((serverId) => sendLevel(serverId).catch(logFailure('setting the log level'))));
    },

    release: async (holder) => {
      const held = [...subscriptions].flatMap(([serverId, ofServer]) =>
        [...ofServer].filter(([, { holders }]) => holders.has(holder)).map(([uri]) => ({ serverId, uri })),
      );
      await Promise.all(held.map(({ serverId, uri }) => letGo(holder, serverId, uri)));
      const wanted = levels.get(holder);
      levels.delete(holder);
      await Promise.all(
        [...(wanted?.serverIds ?? [])].map((serverId) =>
          sendLevel(serverId).catch(logFailure('setting the log level')),
        ),
      );
    },

    rowsChanged: ({ serverIds = [], workspaceIds = [] }) => {
      if (serverIds.length > 0 || workspaceIds.length > 0) {
        emit({ kind: 'rows-changed', serverIds, workspaceIds });
      }
    },
  };
}
