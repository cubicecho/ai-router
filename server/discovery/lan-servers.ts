import { createServerFinder, type ServerFinder, type ServerFinderDeps } from '@cubicecho/mcp-discovery/mdns';
import type { SnapshotServer } from '../db/snapshot.ts';
import { suggestServerName } from '../tools/installer.ts';
import { isHttpTransport } from '../tools/shapes.ts';

/** What a found server's local name falls back to when nothing valid can be made of its names. */
const FALLBACK_NAME = 'server';

/** The first number a taken name is suffixed with: `skills`, then `skills-2`. */
const FIRST_SUFFIX = 2;

/** One or more slashes at the end of a path. */
const TRAILING_SLASHES = /\/+$/;

/** A server found on the local network, offered to a person to add. Never added by the router itself. */
export interface LanServerSuggestion {
  /** Unique on the network: the mDNS instance name it is announced under, such as `MCP Skills on nas`. */
  key: string;
  /** The name it gives itself over MCP, such as `mcp-skills`; null when it wants credentials before saying. */
  serverName: string | null;
  title: string | null;
  version: string | null;
  /** Its streamable-HTTP endpoint. */
  url: string;
  /** Headers its announcement says a client must send, such as `Authorization`. Their values are for a person to give. */
  requiredHeaders: string[];
  /** Whether it wants credentials before it says what it is: it answered 401 or 403. */
  needsCredentials: boolean;
  /** A name no server uses yet, made from the name it gives itself, else its instance name. */
  suggestedName: string;
  /** The server already at its URL, or null when none is. */
  addedAs: string | null;
}

/** What the LAN watch needs from the router. */
export interface LanServersDeps extends Pick<ServerFinderDeps, 'isWanted' | 'log' | 'watch'> {
  /** Every mDNS instance name the router announces, so it never offers itself. */
  ownInstanceNames: readonly string[];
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
 * @param raw - The name it gives itself, or its instance name.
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
 * One spelling of an endpoint URL.
 *
 * @param url - A URL.
 * @returns It without a trailing slash or fragment, with the host lower-cased and a default port dropped; as given
 * when it does not parse.
 */
function normalizedUrl(url: string): string {
  const isUnparsable = URL.canParse(url) === false;
  if (isUnparsable) {
    return url;
  }
  const { origin, pathname, search } = new URL(url);
  return `${origin}${pathname.replace(TRAILING_SLASHES, '')}${search}`;
}

/**
 * Builds the LAN watch; nothing is watched until the first `sync`.
 *
 * @param deps - The switch, the router's own instance names, its servers, and the network watch.
 * @returns The watch.
 *
 * @remarks
 * Anything on the LAN can advertise, and what a server says of itself is unauthenticated, so a found server is only
 * ever a suggestion: a person adds it with `installServer`, and gives any header it needs. One that wants
 * credentials before it says what it is is offered all the same, under its instance name. The router's own
 * announcements are left out.
 */
export function createLanServers({ servers, ownInstanceNames, ...deps }: LanServersDeps): LanServers {
  const finder = createServerFinder({ ...deps, ownInstanceNames: () => ownInstanceNames });
  return {
    isWatching: finder.isWatching,
    sync: finder.sync,
    close: finder.close,
    list: () => {
      const known = [...servers()];
      const taken = new Set(known.map((server) => server.name));
      return finder.servers().map(({ key, discovered, connection }): LanServerSuggestion => {
        const url = normalizedUrl(connection.url);
        const added = known.find(({ transport }) => isHttpTransport(transport) && normalizedUrl(transport.url) === url);
        const serverInfo = discovered?.serverInfo ?? null;
        return {
          key,
          serverName: serverInfo?.name ?? null,
          title: serverInfo?.title ?? null,
          version: serverInfo?.version ?? null,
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
