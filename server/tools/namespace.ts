import { SEPARATOR } from '@cubicecho/agent-mcp-pool';
import type { CallToolResult } from '@cubicecho/mcp-host';

// How a prompt's name and a resource's URI carry the server they belong to on /mcp/w/<workspace>: `<server>__` in
// front, as a tool's name does. A tool's name is the pool's (qualified, so it may be cut); a prompt's name and a URI
// are kept whole, so they always split back.

/** One of the workspace's servers, as a name or URI is routed to it. */
export interface NamedServer {
  /** The server's id, which the pool dials. */
  id: string;
  /** The server's name, which namespaces what it offers. */
  name: string;
}

/** A namespaced name or URI taken apart. */
export interface Routed {
  server: NamedServer;
  /** The name or URI as the server itself knows it. */
  name: string;
}

/**
 * Puts a server's name in front of a name or URI it offers.
 *
 * @param server - The server's name.
 * @param name - The prompt's name, or the resource's URI or URI template, as the server gave it.
 * @returns `<server>__<name>`.
 */
export function namespaced(server: string, name: string): string {
  return `${server}${SEPARATOR}${name}`;
}

/**
 * Finds the server a namespaced name or URI belongs to.
 *
 * @param full - The name or URI as the client sent it.
 * @param servers - The workspace's servers; the longest name that matches wins, since a name may contain `__`.
 * @returns The server and the name as it knows it, or undefined when none of the servers is in front of it.
 */
export function routeName(full: string, servers: readonly NamedServer[]): Routed | undefined {
  const longestFirst = [...servers].sort((a, b) => b.name.length - a.name.length);
  for (const server of longestFirst) {
    const prefix = namespaced(server.name, '');
    if (full.startsWith(prefix) && full.length > prefix.length) {
      return { server, name: full.slice(prefix.length) };
    }
  }
  return undefined;
}

/**
 * Namespaces the URIs a tool result links to or embeds, so a client reads them back through the door.
 *
 * @param server - The name of the server the result came from.
 * @param result - The result; not changed.
 * @returns A copy whose `resource_link` blocks and embedded resources carry `<server>__` URIs. Nothing else is
 * touched: `structuredContent` is the tool's own data.
 */
export function namespaceResultLinks(server: string, result: CallToolResult): CallToolResult {
  if (!Array.isArray(result.content)) {
    return result;
  }
  const content = result.content.map((block) => {
    if (block.type === 'resource_link') {
      return { ...block, uri: namespaced(server, block.uri) };
    }
    if (block.type === 'resource') {
      return { ...block, resource: { ...block.resource, uri: namespaced(server, block.resource.uri) } };
    }
    return block;
  });
  return { ...result, content };
}
