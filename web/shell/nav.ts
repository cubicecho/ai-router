/** The settings tabs, in the order the Settings page shows them. */
export const SETTINGS_TABS = [
  { value: 'providers', to: '/settings/providers', label: 'Providers' },
  { value: 'servers', to: '/settings/servers', label: 'MCP servers' },
  { value: 'machines', to: '/settings/machines', label: 'Machines' },
  { value: 'workspaces', to: '/settings/workspaces', label: 'Workspaces' },
] as const;

/** One settings tab. */
export type SettingsTab = (typeof SETTINGS_TABS)[number];

/** Where Settings opens when no tab is named. */
export const FIRST_SETTINGS_TAB: SettingsTab = SETTINGS_TABS[0];

/** The pages that were places of their own before they became settings tabs, each with the tab it now is. */
export const MOVED_TO_SETTINGS = [
  { from: '/providers', to: '/settings/providers' },
  { from: '/servers', to: '/settings/servers' },
  { from: '/machines', to: '/settings/machines' },
  { from: '/workspaces', to: '/settings/workspaces' },
] as const;

/** The path the Settings page is at. */
export const SETTINGS_PATH = '/settings';

/** A workspace's page: `/workspaces/<slug>`, and the old `/workspaces/<slug>/settings` that redirects to it. */
const WORKSPACE_PATH = /^\/workspaces\/([^/]+)/;

/**
 * Finds the settings tab a path is on.
 *
 * @param pathname - The location's path.
 * @returns The tab, or `undefined` off the Settings page.
 */
export function settingsTabAt(pathname: string): SettingsTab | undefined {
  return SETTINGS_TABS.find((tab) => pathname === tab.to || pathname.startsWith(`${tab.to}/`));
}

/**
 * Finds the workspace a path is in.
 *
 * @param pathname - The location's path.
 * @returns The workspace's slug, or `undefined` outside a workspace.
 */
export function workspaceSlugAt(pathname: string): string | undefined {
  const slug = WORKSPACE_PATH.exec(pathname)?.[1];
  return slug === undefined ? undefined : decodeURIComponent(slug);
}
