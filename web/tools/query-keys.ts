// Every query key the Tools area uses. Each starts with the upstream, and a key that starts with another is
// invalidated along with it.
import { type CapabilityScope, SCOPE_SERVER } from './capability-scope';

/** The upstream every key here starts with. */
const UPSTREAM = 'mcp-router';

/**
 * The key everything a scope offers sits under: its server's or its workspace's.
 *
 * @param scope - The server or workspace.
 * @returns Such as `['mcp-router', 'servers', id]`.
 */
function scopeOf(scope: CapabilityScope) {
  return scope.kind === SCOPE_SERVER ? mcpKeys.server(scope.id) : mcpKeys.workspace(scope.id);
}

/** The area's query keys. A list read for a picker is `… 'list'`, under the list it is part of. */
export const mcpKeys = {
  servers: [UPSTREAM, 'servers'] as const,
  serverList: [UPSTREAM, 'servers', 'list'] as const,
  server: (id: string) => [UPSTREAM, 'servers', id] as const,
  serverRuntime: (id: string) => [UPSTREAM, 'servers', id, 'runtime'] as const,
  workspaces: [UPSTREAM, 'workspaces'] as const,
  workspaceList: [UPSTREAM, 'workspaces', 'list'] as const,
  workspace: (id: string) => [UPSTREAM, 'workspaces', id] as const,
  registries: [UPSTREAM, 'registries'] as const,
  registryServers: (registry: string, search: string) => [UPSTREAM, 'registries', registry, 'servers', search] as const,
  lanServers: [UPSTREAM, 'lan-servers'] as const,
  status: [UPSTREAM, 'status'] as const,
  scopeTools: (scope: CapabilityScope) => [...scopeOf(scope), 'tools'] as const,
  scopeResources: (scope: CapabilityScope) => [...scopeOf(scope), 'resources'] as const,
  scopePrompts: (scope: CapabilityScope) => [...scopeOf(scope), 'prompts'] as const,
  scopeActivity: (scope: CapabilityScope) => [...scopeOf(scope), 'activity'] as const,
};

/** What installing or removing a server makes stale: the servers, and the LAN servers it may have been one of. */
export const SERVER_CHANGE_KEYS = [mcpKeys.servers, mcpKeys.lanServers] as const;

/** What a change to a workspace makes stale: the workspaces, and the servers that are its members. */
export const WORKSPACE_CHANGE_KEYS = [mcpKeys.workspaces, mcpKeys.servers] as const;
