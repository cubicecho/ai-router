import { hostname } from 'node:os';
import type { AdvertiseOptions } from '@cubicecho/mcp-discovery/mdns';

/** The agents' MCP door, the router's only HTTP MCP endpoint: the admin server is reached in process. */
export const AGENTS_MCP_PATH = '/mcp';

/** The header every call to the agents door needs. Its value, a workspace key, is never announced. */
const AUTH_HEADER = 'Authorization';

/** An MCP endpoint the router announces over mDNS: what `advertise` takes, but the port. */
export type AnnouncedEndpoint = Required<Pick<AdvertiseOptions, 'name' | 'path' | 'requiredHeaders'>>;

/**
 * The name the router announces its agents door by over mDNS.
 *
 * @param [host] - The machine's hostname.
 * @returns Such as `AI Router on nas`.
 */
export function mdnsInstanceName(host: string = hostname()): string {
  return `AI Router on ${host}`;
}

/**
 * Lists the MCP endpoints the router announces on the network, one mDNS instance each: `/mcp`, its only HTTP one.
 *
 * @param [host] - The machine's hostname, which keeps instance names apart when two routers share a network.
 * @returns The endpoints, each naming the header it needs and never its value.
 *
 * @remarks
 * An announcement is public, so it names the endpoint and nothing behind it: which agents a key reaches is told only
 * to the key, by `tools/list`. A client asks the endpoint what it is over MCP; without a key the door answers 401,
 * which a watcher reads as "needs credentials".
 */
export function announcedEndpoints(host: string = hostname()): AnnouncedEndpoint[] {
  return [{ name: mdnsInstanceName(host), path: AGENTS_MCP_PATH, requiredHeaders: [AUTH_HEADER] }];
}
