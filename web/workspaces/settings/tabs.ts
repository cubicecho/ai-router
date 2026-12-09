import { Feature, type Features, isShownWith } from '@/app/features';

/**
 * A workspace page's tabs, in order, each a child route of `/workspaces/$slug` at its own URL, with the parts it
 * belongs to. Models are the workspace's runners, so they belong to agents.
 */
export const WORKSPACE_TABS = [
  { value: 'connect', to: '/workspaces/$slug', path: '', label: 'Connect', shownWith: [] },
  { value: 'models', to: '/workspaces/$slug/models', path: 'models', label: 'Models', shownWith: [Feature.Agents] },
  {
    value: 'mcp-servers',
    to: '/workspaces/$slug/mcp-servers',
    path: 'mcp-servers',
    label: 'MCP servers',
    shownWith: [Feature.Tools],
  },
  { value: 'workers', to: '/workspaces/$slug/workers', path: 'workers', label: 'Workers', shownWith: [Feature.Agents] },
  { value: 'general', to: '/workspaces/$slug/general', path: 'general', label: 'General', shownWith: [] },
] as const;

/** One of a workspace page's tabs. */
export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

/**
 * A workspace page's tabs for the parts that are on.
 *
 * @param features - What is on.
 * @returns The tabs, in order.
 */
export function workspaceTabsFor(features: Features): WorkspaceTab[] {
  return WORKSPACE_TABS.filter((tab) => isShownWith(features, tab.shownWith));
}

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
