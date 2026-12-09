/** A workspace page's tabs, in order, each a child route of `/workspaces/$slug` at its own URL. */
export const WORKSPACE_TABS = [
  { value: 'connect', to: '/workspaces/$slug', path: '', label: 'Connect' },
  { value: 'models', to: '/workspaces/$slug/models', path: 'models', label: 'Models' },
  { value: 'mcp-servers', to: '/workspaces/$slug/mcp-servers', path: 'mcp-servers', label: 'MCP servers' },
  { value: 'workers', to: '/workspaces/$slug/workers', path: 'workers', label: 'Workers' },
  { value: 'general', to: '/workspaces/$slug/general', path: 'general', label: 'General' },
] as const;

/** One of a workspace page's tabs. */
export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

/** The tab a workspace page opens on. */
export const FIRST_WORKSPACE_TAB: WorkspaceTab = WORKSPACE_TABS[0];

/** What follows `/workspaces/<slug>` in a path: nothing, or `/<tab>`. */
const TAB_PATH = /^\/workspaces\/[^/]+\/?([^/]*)/;

/**
 * Finds the workspace tab a path is on.
 *
 * @param pathname - The location's path.
 * @returns The tab; the first for the workspace's own path, or for a path no tab has.
 */
export function workspaceTabAt(pathname: string): WorkspaceTab {
  const path = TAB_PATH.exec(pathname)?.[1] ?? '';
  return WORKSPACE_TABS.find((tab) => tab.path === path) ?? FIRST_WORKSPACE_TAB;
}
