import { isSameEndpoint } from '@cubicecho/mcp-discovery';
import { createServerFinder, type ServerFinder, type ServerFinderDeps } from '@cubicecho/mcp-discovery/mdns';
import type { SnapshotServer } from '../db/snapshot.ts';
import { suggestServerName } from '../tools/installer.ts';
import { isHttpTransport } from '../tools/shapes.ts';

/** What a found server's local name falls back to when nothing valid can be made of its card's name. */
const FALLBACK_NAME = 'server';

/** The first number a taken name is suffixed with: `skills`, then `skills-2`. */
const FIRST_SUFFIX = 2;

/** A server found on the local network, offered to a person to add. Never added by the router itself. */
export interface LanServerSuggestion {
  /** Unique on the network: the host's mDNS name and the card's name. */
  key: string;
  /** The card's name, such as `io.github.cubicecho.mcp-skills.nas/skills`. */
  cardName: string;
  title: string | null;
  description: string;
  version: string;
  /** The host's mDNS instance name, such as `MCP Skills on nas`. */
  host: string;
  /** Its streamable-HTTP endpoint. */
  url: string;
  /** Headers the card says a client must send, such as `Authorization`. Their values are for a person to give. */
  requiredHeaders: string[];
  /** A name no server uses yet, made from the card's name. */
  suggestedName: string;
  /** The server already at its URL, or null when none is. */
  addedAs: string | null;
}

/** What the LAN watch needs from the router. */
export interface LanServersDeps extends Pick<ServerFinderDeps, 'isWanted' | 'log' | 'watch'> {
  /** The router's own mDNS instance name, so it never offers itself. */
  ownInstanceName: string;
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
 * @param cardName - The card's name.
 * @param taken - The names in use.
 * @returns Such as `skills`, or `skills-2` when `skills` is taken.
 */
function freeName(cardName: string, taken: ReadonlySet<string>): string {
  const base = suggestServerName(cardName) ?? FALLBACK_NAME;
  let candidate = base;
  for (let suffix = FIRST_SUFFIX; taken.has(candidate); suffix++) {
    candidate = `${base}-${suffix}`;
  }
  return candidate;
}

/**
 * Builds the LAN watch; nothing is watched until the first `sync`.
 *
 * @param deps - The switch, the router's own name, its servers, and the network watch.
 * @returns The watch.
 *
 * @remarks
 * Cards are unauthenticated and anything on the LAN can advertise, so a found server is only ever a suggestion: a
 * person adds it with `installServer`, and gives any header it needs. The router's own card, and one with no
 * streamable-HTTP URL it can use as it stands, are left out.
 */
export function createLanServers({ servers, ownInstanceName, ...deps }: LanServersDeps): LanServers {
  const finder = createServerFinder({ ...deps, ownInstanceName: () => ownInstanceName });
  return {
    isWatching: finder.isWatching,
    sync: finder.sync,
    close: finder.close,
    list: () => {
      const known = [...servers()];
      const taken = new Set(known.map((server) => server.name));
      return finder.servers().map(({ key, host, card, connection }): LanServerSuggestion => {
        const added = known.find(
          ({ transport }) => isHttpTransport(transport) && isSameEndpoint(transport.url, connection.url),
        );
        return {
          key,
          cardName: card.name,
          title: card.title ?? null,
          description: card.description,
          version: card.version,
          host: host.name,
          url: connection.url,
          requiredHeaders: connection.requiredHeaders,
          suggestedName: freeName(card.name, taken),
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
