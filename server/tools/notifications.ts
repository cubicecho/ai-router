import { randomBytes } from 'node:crypto';
import type { LoggingLevel } from '@cubicecho/agent-mcp-pool';
import { type McpHostHandler, type McpServer, ProtocolError, ProtocolErrorCode } from '@cubicecho/mcp-host';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client.ts';
import { workspaceServers } from '../db/tables/workspace-servers.ts';
import { type NamedServer, namespaced, type Routed, routeName } from './namespace.ts';
import { ListKind, type ServerSignal, type ServerSignals, severityOf } from './server-signals.ts';
import type { WorkspaceOffer } from './workspace-tools.ts';

// What reaches a workspace's clients on /mcp/w/<workspace> unasked: its servers' list changes, log lines and resource
// updates, and a list change when the workspace's servers themselves change. Each workspace has an HTTP handler of its
// own, so a change is told only to that workspace's clients:
//
// - A 2025-era client hears in its session: every list change, the log lines of the workspace's servers at or above
//   the level it set, and an update of each resource it subscribed to.
// - A 2026-07-28 client hears on a `subscriptions/listen` stream it holds open: the list changes and the updates of
//   the resources it names in the stream's filter. There is no session to send it log lines on.

/** What `subscriptions/listen` asks, as far as the door reads it: the resources its filter names. */
const listenSchema = z.object({
  method: z.literal('subscriptions/listen'),
  params: z.object({
    notifications: z.object({ resourceSubscriptions: z.array(z.string()).optional() }),
  }),
});

/** Random bytes in a listen stream's holder name: only enough that two streams never share one. */
const HOLDER_BYTES = 9;
/** What a listen stream's holder name starts with, so it never equals a session's id. */
const LISTEN_HOLDER_PREFIX = 'listen_';

/** A 2025-era session on the door: the workspace it was opened through, and what its client asked to hear. */
interface OpenSession {
  workspaceId: string;
  /** The least severe log line it hears; every line until it sets one. */
  level: LoggingLevel | undefined;
  /** The resources it subscribed to, namespaced as it named them. */
  uris: Set<string>;
}

/** The door's clients that hear notifications, and what each workspace's handler tells them. */
export interface NotificationRelay {
  /** Finds the handler serving a workspace, building it the first time. */
  handlerFor(workspaceId: string): McpHostHandler;
  /** Remembers which servers a workspace's request found connected, so their signals reach its clients. */
  saw(offer: WorkspaceOffer): void;
  /** The workspace a 2025-era session was opened through, or undefined for one the door doesn't know. */
  workspaceOf(sessionId: string): string | undefined;
  /**
   * Readies a 2025-era session's instance: remembers the session, and answers `logging/setLevel`,
   * `resources/subscribe` and `resources/unsubscribe` when the instance declared them.
   *
   * @param mcp - The session's instance, its capabilities already registered.
   * @param sessionId - The session.
   * @param offer - What the workspace offers the request being served.
   */
  serveSession(mcp: McpServer, sessionId: string, offer: () => WorkspaceOffer): void;
  /**
   * Holds the resource subscriptions a 2026-07-28 `subscriptions/listen` names for as long as its stream is open, so
   * their servers send updates. Anything else is let through untouched.
   *
   * @param body - The request's parsed body.
   * @param offer - What the workspace offers the request.
   * @param onClose - Registers what to do once the stream closes, called after the subscriptions are held.
   */
  holdListen(body: unknown, offer: WorkspaceOffer, onClose: (release: () => void) => void): Promise<void>;
  /** Ends every workspace's exchanges and sessions. Called once, on shutdown. */
  close(): Promise<void>;
}

/** What the relay is built from. */
export interface NotificationRelayDeps {
  db: DB;
  signals: ServerSignals;
  /** Builds a workspace's handler: the door's, with its factory and settings. */
  buildHandler: () => McpHostHandler;
}

/**
 * Logs a notification that could not be sent, so the others still go.
 *
 * @param error - Why.
 */
function logUnsent(error: unknown): void {
  console.error('[tools] a notification was not sent:', error instanceof Error ? error.message : error);
}

/**
 * Builds the relay and starts hearing the servers' signals.
 *
 * @param deps - The database, the servers' signals, and how to build a workspace's handler.
 * @returns The relay.
 */
export function createNotificationRelay({ db, signals, buildHandler }: NotificationRelayDeps): NotificationRelay {
  const handlers = new Map<string, McpHostHandler>();
  const serversOf = new Map<string, readonly NamedServer[]>();
  const sessions = new Map<string, OpenSession>();

  /**
   * Finds the workspaces whose last request found a server connected.
   *
   * @param serverId - The server.
   * @returns Each such workspace, with the server as it names it.
   */
  const workspacesWith = (serverId: string): Array<{ workspaceId: string; server: NamedServer }> =>
    [...serversOf].flatMap(([workspaceId, servers]) => {
      const server = servers.find(({ id }) => id === serverId);
      return server === undefined ? [] : [{ workspaceId, server }];
    });

  /**
   * Tells a workspace's clients that lists changed.
   *
   * @param workspaceId - The workspace.
   * @param lists - The lists.
   */
  const tellListsChanged = (workspaceId: string, lists: readonly ListKind[]): void => {
    const notify = handlers.get(workspaceId)?.notify;
    if (notify === undefined) {
      return;
    }
    for (const list of lists) {
      if (list === ListKind.Tools) {
        notify.toolsChanged();
      } else if (list === ListKind.Prompts) {
        notify.promptsChanged();
      } else {
        notify.resourcesChanged();
      }
    }
  };

  /**
   * Finds the instances of a workspace's open 2025-era sessions.
   *
   * @param workspaceId - The workspace.
   * @returns Each session with its instance.
   */
  const sessionsIn = (workspaceId: string): Array<{ session: OpenSession; mcp: McpServer }> => {
    const handler = handlers.get(workspaceId);
    return [...sessions].flatMap(([id, session]) => {
      const mcp = session.workspaceId === workspaceId ? handler?.sessions.server(id) : undefined;
      return mcp === undefined ? [] : [{ session, mcp }];
    });
  };

  /**
   * Tells every workspace whose servers or links a write changed that all its lists may have.
   *
   * @param serverIds - Servers whose rows changed.
   * @param workspaceIds - Workspaces whose links changed.
   */
  const tellRowsChanged = async (serverIds: readonly string[], workspaceIds: readonly string[]): Promise<void> => {
    const linked =
      serverIds.length === 0
        ? []
        : await db
            .select({ workspaceId: workspaceServers.workspaceId })
            .from(workspaceServers)
            .where(inArray(workspaceServers.serverId, [...serverIds]));
    const told = new Set([
      ...workspaceIds,
      ...linked.map(({ workspaceId }) => workspaceId),
      ...serverIds.flatMap((serverId) => workspacesWith(serverId).map(({ workspaceId }) => workspaceId)),
    ]);
    for (const workspaceId of told) {
      tellListsChanged(workspaceId, Object.values(ListKind));
    }
  };

  /**
   * Hands one signal to the clients that hear it.
   *
   * @param signal - What a server said, or what changed.
   */
  const relay = (signal: ServerSignal): void => {
    if (signal.kind === 'rows-changed') {
      tellRowsChanged(signal.serverIds, signal.workspaceIds).catch(logUnsent);
      return;
    }
    for (const { workspaceId, server } of workspacesWith(signal.serverId)) {
      if (signal.kind === 'list-changed') {
        tellListsChanged(workspaceId, [signal.list]);
        continue;
      }
      if (signal.kind === 'resource-updated') {
        const uri = namespaced(server.name, signal.uri);
        handlers.get(workspaceId)?.notify.resourceUpdated(uri);
        for (const { session, mcp } of sessionsIn(workspaceId)) {
          if (session.uris.has(uri)) {
            mcp.server.sendResourceUpdated({ uri }).catch(logUnsent);
          }
        }
        continue;
      }
      const { level, logger, data } = signal.message;
      const named = logger === undefined ? server.name : namespaced(server.name, logger);
      for (const { session, mcp } of sessionsIn(workspaceId)) {
        const hears =
          mcp.server.getCapabilities().logging !== undefined &&
          (session.level === undefined || severityOf(level) >= severityOf(session.level));
        if (hears) {
          mcp.server.sendLoggingMessage({ level, logger: named, data }).catch(logUnsent);
        }
      }
    }
  };
  signals.listen(relay);

  /**
   * Finds the server a namespaced URI belongs to.
   *
   * @param uri - The URI as the client sent it.
   * @param servers - The workspace's servers.
   * @returns The server and the URI as it knows it.
   * @throws A `ProtocolError` (invalid params) when none of them is in front of it.
   */
  const routeUri = (uri: string, servers: readonly NamedServer[]): Routed => {
    const routed = routeName(uri, servers);
    if (routed === undefined) {
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, `This workspace has no resource ${uri}.`);
    }
    return routed;
  };

  return {
    handlerFor: (workspaceId) => {
      const kept = handlers.get(workspaceId);
      if (kept !== undefined) {
        return kept;
      }
      const handler = buildHandler();
      handler.sessions.onClose((id) => {
        sessions.delete(id);
        signals.release(id).catch(logUnsent);
      });
      handlers.set(workspaceId, handler);
      return handler;
    },

    saw: (offer) => {
      serversOf.set(offer.workspaceId, offer.servers);
    },

    workspaceOf: (sessionId) => sessions.get(sessionId)?.workspaceId,

    serveSession: (mcp, sessionId, offer) => {
      const session: OpenSession = { workspaceId: offer().workspaceId, level: undefined, uris: new Set() };
      sessions.set(sessionId, session);
      const declared = mcp.server.getCapabilities();
      if (declared.logging !== undefined) {
        // In place of the SDK's own, which keeps the level for its instance alone.
        mcp.server.setRequestHandler('logging/setLevel', async ({ params }) => {
          session.level = params.level;
          await signals.setLevel(
            sessionId,
            offer().servers.map(({ id }) => id),
            params.level,
          );
          return {};
        });
      }
      if (declared.resources?.subscribe === true) {
        mcp.server.setRequestHandler('resources/subscribe', async ({ params }) => {
          const { server, name } = routeUri(params.uri, offer().servers);
          await signals.subscribe(sessionId, server.id, name);
          session.uris.add(params.uri);
          return {};
        });
        mcp.server.setRequestHandler('resources/unsubscribe', async ({ params }) => {
          const { server, name } = routeUri(params.uri, offer().servers);
          session.uris.delete(params.uri);
          await signals.unsubscribe(sessionId, server.id, name);
          return {};
        });
      }
    },

    holdListen: async (body, offer, onClose) => {
      const listen = listenSchema.safeParse(body);
      const uris = listen.success ? (listen.data.params.notifications.resourceSubscriptions ?? []) : [];
      const isHeld = uris.length > 0 && offer.capabilities.resources?.subscribe === true;
      if (!isHeld) {
        return;
      }
      const holder = `${LISTEN_HOLDER_PREFIX}${randomBytes(HOLDER_BYTES).toString('base64url')}`;
      await Promise.all(
        uris.map(async (uri) => {
          const routed = routeName(uri, offer.servers);
          if (routed !== undefined) {
            await signals.subscribe(holder, routed.server.id, routed.name).catch(logUnsent);
          }
        }),
      );
      onClose(() => {
        signals.release(holder).catch(logUnsent);
      });
    },

    close: async () => {
      await Promise.all([...handlers.values()].map((handler) => handler.close()));
    },
  };
}
