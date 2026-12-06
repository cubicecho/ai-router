import { isSameEndpoint } from '@cubicecho/mcp-discovery';
import {
  createServerFinder,
  type LanServer,
  type ServerFinder,
  type ServerFinderDeps,
} from '@cubicecho/mcp-discovery/mdns';
import type { SnapshotServer } from '../db/snapshot.ts';
import { suggestServerName } from '../tools/installer.ts';
import { isHttpTransport } from '../tools/shapes.ts';

/** What a found server's local name falls back to when nothing valid can be made of its name. */
const FALLBACK_NAME = 'server';

/** The first number a taken name is suffixed with: `skills`, then `skills-2`. */
const FIRST_SUFFIX = 2;

/** A server found on the local network, offered to a person to add. Never added by the router itself. */
export interface LanServerSuggestion {
  /** The mDNS instance name its endpoint is announced under, unique on the network, such as `MCP Skills on nas`. */
  key: string;
  /** The name it gave itself, or null when it wants a key before saying what it is. */
  name: string | null;
  title: string | null;
  /** Its version, or null when it wants a key before saying. */
  version: string | null;
  /** The machine it is on, by its mDNS host name, such as `nas.local`. */
  host: string;
  /** Its streamable-HTTP endpoint. */
  url: string;
  /** Headers its announcement says a client must send, such as `Authorization`. Their values are for a person to give. */
  requiredHeaders: string[];
  /** Whether it answered 401 or 403 when asked what it is, so it says nothing of itself until given a key. */
  needsCredentials: boolean;
  /** A name no server uses yet, made from its name, else its instance name. */
  suggestedName: string;
  /** The server already at its URL, or null when none is. */
  addedAs: string | null;
}

/** What the LAN watch needs from the router. */
export interface LanServersDeps
  extends Pick<ServerFinderDeps, 'isWanted' | 'ownInstanceNames' | 'ownPort' | 'log' | 'watch'> {
  /** The router's servers, to tell which found servers are added and which names are taken. */
  servers: () => Iterable<Pick<SnapshotServer, 'name' | 'transport'>>;
}

/** The servers found on the local network, as the router offers them. */
export interface LanServers extends Pick<ServerFinder, 'isWatching' | 'sync' | 'close'> {
  /** Every found server it can offer, with what it is added as. */
  list: () => LanServerSuggestion[];
}

/**
 * A local name for a found server that no server uses yet.
 *
 * @param raw - What to make it from: the name it gave itself, or its instance name.
 * @param taken - The names in use.
 * @returns Such as `skills`, or `skills-2` when `skills` is taken.
 */
function freeName(raw: string, taken: ReadonlySet<string>): string {
  const base = suggestServerName(raw) ?? FALLBACK_NAME;
  let candidate = base;
  for (let suffix = FIRST_SUFFIX; taken.has(candidate); suffix++) {
    candidate = `${base}-${suffix}`;
  }
  return candidate;
}

/**
 * Builds the LAN watch; nothing is watched until the first `sync`.
 *
 * @param deps - The switch, the router's own instance names and port, its servers, and the network watch.
 * @returns The watch.
 *
 * @remarks
 * mDNS and `server/discover` are unauthenticated and anything on the LAN can announce, so a found server is only
 * ever a suggestion: a person adds it with `installServer`, and gives any header it needs. The router's own
 * endpoints, by their instance names or by this machine announcing on its port, are left out. One that wants a key
 * before it says what it is stays on the list, with `needsCredentials`.
 */
export function createLanServers({ servers, ...deps }: LanServersDeps): LanServers {
  const finder = createServerFinder(deps);
  return {
    isWatching: finder.isWatching,
    sync: finder.sync,
    close: finder.close,
    list: () => {
      const known = [...servers()];
      const taken = new Set(known.map((server) => server.name));
      return finder.servers().map(({ key, endpoint, discovered, connection }: LanServer): LanServerSuggestion => {
        const added = known.find(
          ({ transport }) => isHttpTransport(transport) && isSameEndpoint(transport.url, connection.url),
        );
        const serverInfo = discovered?.serverInfo;
        return {
          key,
          name: serverInfo?.name ?? null,
          title: serverInfo?.title ?? null,
          version: serverInfo?.version ?? null,
          host: endpoint.host,
          url: connection.url,
          requiredHeaders: connection.requiredHeaders,
          needsCredentials: discovered === null,
          suggestedName: freeName(serverInfo?.name ?? key, taken),
          addedAs: added?.name ?? null,
        };
      });
    },
  };
}

/**
 * A LAN watch that never watches, for an app built without one (tests, tools).
 *
 * @returns One whose list is always empty.
 */
export function idleLanServers(): LanServers {
  return { isWatching: () => false, sync: async () => undefined, list: () => [], close: async () => undefined };
}
