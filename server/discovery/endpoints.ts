import { hostname } from 'node:os';
import { type AdvertiseOptions, fitInstanceName } from '@cubicecho/mcp-discovery/mdns';

/** The agents' MCP door, the router's only HTTP MCP endpoint: the admin server is reached in process. */
export const AGENTS_MCP_PATH = '/mcp';

/** The header a workspace key goes in (`x-api-key` works too). Only its name is announced, never a key. */
const AUTH_HEADER = 'Authorization';

/**
 * The name the router announces its agents door under over mDNS, and skips when it finds itself.
 *
 * @param [host] - The machine's hostname.
 * @returns `AI Router on <host>`, fitted to one DNS label, such as `AI Router on nas`.
 */
export function mdnsInstanceName(host: string = hostname()): string {
  return fitInstanceName(`AI Router on ${host}`);
}

/**
 * The MCP endpoints the router announces on the network, one mDNS instance each: today only `/mcp`.
 *
 * @param port - The port the router listens on.
 * @param [host] - The machine's hostname.
 * @returns What to announce for each endpoint, each under its own instance name.
 *
 * @remarks
 * An announcement is public, so it names the header a workspace key goes in and nothing behind the door: which agents
 * a key reaches is told only to the key, by `tools/list`.
 */
export function mcpEndpoints(port: number, host: string = hostname()): AdvertiseOptions[] {
  return [{ name: mdnsInstanceName(host), port, path: AGENTS_MCP_PATH, requiredHeaders: [AUTH_HEADER] }];
}
