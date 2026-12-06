import { hostname } from 'node:os';
import { type AdvertiseOptions, fitInstanceName } from '@cubicecho/mcp-discovery/mdns';
import { KIND_AGENTS, type AdvertiseOptions as ProviderAdvertiseOptions } from '@cubicecho/provider-discovery/mdns';

/** The agents' MCP door, the router's only HTTP MCP endpoint: the admin server is reached in process. */
export const AGENTS_MCP_PATH = '/mcp';

/** The agents endpoint, OpenAI-compatible: every model it lists is an agent. */
export const AGENTS_API_PATH = '/v1';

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

/**
 * The name the router announces its agents endpoint under as a provider, apart from its MCP doors' names.
 *
 * @param [host] - The machine's hostname.
 * @returns `AI Router agents on <host>`, fitted to one DNS label, such as `AI Router agents on nas`.
 */
export function providerInstanceName(host: string = hostname()): string {
  return fitInstanceName(`AI Router agents on ${host}`);
}

/**
 * The OpenAI-compatible endpoints the router announces on the network as `_llm._tcp` providers: its agents endpoint
 * `/v1`.
 *
 * @param port - The port the router listens on.
 * @param [host] - The machine's hostname.
 * @returns What to announce for each endpoint, each under its own instance name.
 *
 * @remarks
 * It is announced as `agents`, so a client knows each model id it lists is an agent, and names the header a workspace
 * key goes in, never a key, an agent or a workspace: which agents a key reaches is told only to the key, by
 * `/v1/models`.
 */
export function providerEndpoints(port: number, host: string = hostname()): ProviderAdvertiseOptions[] {
  return [
    {
      name: providerInstanceName(host),
      port,
      path: AGENTS_API_PATH,
      kind: KIND_AGENTS,
      requiredHeaders: [AUTH_HEADER],
    },
  ];
}
