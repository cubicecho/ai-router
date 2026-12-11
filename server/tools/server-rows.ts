import {
  createTransport,
  type McpServerConfig,
  MINIMAL_CHILD_ENV,
  type TransportFactory,
} from '@cubicecho/agent-mcp-pool';
import type { SealedEntries, Server } from '../db/tables/servers.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { ServerKind } from '../servers/vocabulary.ts';

// A server row as agent-mcp-pool dials it: its sealed env and headers opened, and a command's child given only a
// short base environment under its own.

/** What the app calls itself to the servers it dials. */
export const CLIENT_NAME = 'ai-router';

/** A server's row could not become a connection: its secrets don't open, or it lacks what its kind needs. */
export class UnreachableServerError extends Error {
  /**
   * @param message - What is wrong.
   */
  constructor(message: string) {
    super(message);
    this.name = 'UnreachableServerError';
  }
}

/**
 * Builds each child with exactly the minimal base environment and the row's own env, nothing of the app's.
 *
 * @param config - The row being dialled.
 * @param options - The pool's transport options.
 * @returns The transport.
 */
export const exactEnvTransport: TransportFactory = (config, options) =>
  createTransport(config, { ...options, exactEnv: true });

/** The environment variables of the app a command's child may see, under its own env. */
export const CHILD_ENV: readonly string[] = MINIMAL_CHILD_ENV;

/**
 * Opens every value of a sealed record.
 *
 * @param box - The box that sealed them.
 * @param sealed - Names and their sealed values.
 * @returns The same names with their plain values.
 */
function openEntries(box: SecretBox, sealed: SealedEntries): Record<string, string> {
  return Object.fromEntries(Object.entries(sealed).map(([name, value]) => [name, box.open(value)]));
}

/**
 * Turns a server row into the row agent-mcp-pool dials. The id is the server's, and its name namespaces its tools.
 * A url row keeps its connection however long it goes unused; a command row takes the pool's idle clock.
 *
 * @param server - The server as stored.
 * @param box - The box its secrets were sealed with.
 * @returns The pool's row.
 * @throws {@link UnreachableServerError} when a secret can't be opened, or the row lacks its url or command.
 */
export function poolRowOf(server: Server, box: SecretBox): McpServerConfig {
  const base = { id: server.id, slug: server.name, label: server.name, enabled: true };
  try {
    if (server.kind === ServerKind.Url && server.url !== null) {
      // A url server costs nothing while it waits, so it is never stopped for idleness (0 is the pool's "never").
      return {
        ...base,
        transport: 'http',
        url: server.url,
        headers: openEntries(box, server.headersSealed),
        idleTimeoutMs: 0,
      };
    }
    if (server.kind === ServerKind.Command && server.command !== null) {
      return {
        ...base,
        transport: 'stdio',
        command: server.command,
        args: server.args,
        env: openEntries(box, server.envSealed),
      };
    }
  } catch (error) {
    throw new UnreachableServerError(`${server.name}: ${error instanceof Error ? error.message : String(error)}`);
  }
  throw new UnreachableServerError(`${server.name}: a ${server.kind} server needs its ${server.kind}.`);
}
