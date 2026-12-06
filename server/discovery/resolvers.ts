import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import type { Context } from '../core/context.ts';
import { objectType } from '../graphql/object-type.ts';

const DISCOVERY_SDL = parse(`
  """
  An MCP server found on the local network. Only a suggestion: anything on the network can announce, so a person
  adds it with installServer, as a streamable-http server at its url, and gives the headers it needs.
  """
  type LanServer {
    "The mDNS instance name its endpoint is announced under, unique on the network, such as MCP Skills on nas."
    key: String!
    "The name it gave itself, or null when it wants a key before saying what it is."
    name: String
    title: String
    "Its version, or null when it wants a key before saying."
    version: String
    "The machine it is on, by its mDNS host name, such as nas.local."
    host: String!
    "Its streamable-HTTP endpoint."
    url: String!
    "Headers its announcement says a client must send, such as Authorization. A person gives their values."
    requiredHeaders: [String!]!
    "Whether it answered 401 or 403 when asked what it is, so it says nothing of itself until given a key."
    needsCredentials: Boolean!
    "A name no server uses yet, made from its name, else its instance name."
    suggestedName: String!
    "The server already at its url, or null when none is."
    addedAs: String
  }

  "What the router found on the local network."
  type LanDiscovery {
    "Whether the router is watching the network now. MDNS_DISCOVER turns it on."
    watching: Boolean!
    servers: [LanServer!]!
  }

  extend type Query {
    "MCP servers found on the local network over mDNS, to offer people to add. People only."
    lanServers: LanDiscovery!
  }
`);

/**
 * Adds the servers found on the local network, for people (graphql/permissions).
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
export function applyDiscoveryExtension(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, DISCOVERY_SDL);
  const queries = objectType(extended, 'Query').getFields();

  queries.lanServers.resolve = (_parent: unknown, _args: unknown, ctx: Context) => ({
    watching: ctx.lanServers.isWatching(),
    servers: ctx.lanServers.list(),
  });

  return extended;
}
