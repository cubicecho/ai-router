import type { Server } from '../db/tables/servers.ts';
import type { WorkspaceServer } from '../db/tables/workspace-servers.ts';

// A workspace's overrides of a server it uses: env and headers set over the server's name by name, and args and url
// in place of the server's. A link with any of them runs an instance of its own under its own pool key, so what one
// workspace overrides never reaches another; a link with none shares the server's instance.

/** What separates the server's id from the workspace's in the pool key of a link's own instance. */
const LINK_KEY_SEPARATOR = ':w:';

/** The overrides a link holds. */
export type LinkOverrides = Pick<WorkspaceServer, 'envSealed' | 'headersSealed' | 'args' | 'url'>;

/**
 * Builds the pool key a link's own instance runs under.
 *
 * @param serverId - The server.
 * @param workspaceId - The workspace whose overrides it runs with.
 * @returns `<serverId>:w:<workspaceId>`, which is never a server's id.
 */
export function linkKey(serverId: string, workspaceId: string): string {
  return `${serverId}${LINK_KEY_SEPARATOR}${workspaceId}`;
}

/**
 * Finds the server a link's pool key belongs to.
 *
 * @param key - A pool key: a server's id, or a link's own instance's.
 * @returns The server's id: the key itself, or the part before the workspace.
 */
export function serverOfLinkKey(key: string): string {
  const [serverId = key] = key.split(LINK_KEY_SEPARATOR);
  return serverId;
}

/**
 * Tells whether a link overrides anything, and so runs an instance of its own.
 *
 * @param link - The link's overrides.
 * @returns True when it sets an env or header name, args or a url.
 */
export function hasOverrides(link: LinkOverrides): boolean {
  const setsEntries = Object.keys(link.envSealed).length > 0 || Object.keys(link.headersSealed).length > 0;
  return setsEntries || link.args !== null || link.url !== null;
}

/**
 * Applies a link's overrides to its server's row. Sealed values are merged still sealed: both were sealed by the box.
 *
 * @param server - The server as stored.
 * @param link - The link's overrides.
 * @returns The server as the link's instance dials it.
 */
export function withOverrides(server: Server, link: LinkOverrides): Server {
  return {
    ...server,
    envSealed: { ...server.envSealed, ...link.envSealed },
    headersSealed: { ...server.headersSealed, ...link.headersSealed },
    args: link.args ?? server.args,
    url: link.url ?? server.url,
  };
}
