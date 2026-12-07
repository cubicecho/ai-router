import { tabSearch } from '../lib/tab-search.ts';

/** What a server or a workspace offers, each in a tab of its page: its tools, resources and prompts, and its calls. */
export const CAPABILITY_TABS = ['tools', 'resources', 'prompts', 'activity'] as const;
export type CapabilityTab = (typeof CAPABILITY_TABS)[number];

/** Every tab an MCP server's page has, the default first. */
export const SERVER_TABS = ['overview', ...CAPABILITY_TABS] as const;
export type ServerTab = (typeof SERVER_TABS)[number];

/** What each of a server's tabs is called. */
export const SERVER_TAB_LABELS: Readonly<Record<ServerTab, string>> = {
  overview: 'Overview',
  tools: 'Tools',
  resources: 'Resources',
  prompts: 'Prompts',
  activity: 'Activity',
};

/** The server route's `validateSearch`: the open tab. */
export const validateServerSearch = tabSearch(SERVER_TABS);

/** Every tab a workspace's page has, the default first: its servers, then what they offer through it. */
export const WORKSPACE_TABS = ['servers', ...CAPABILITY_TABS] as const;
export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

/** What each of a workspace's tabs is called. */
export const WORKSPACE_TAB_LABELS: Readonly<Record<WorkspaceTab, string>> = {
  servers: 'Servers',
  tools: 'Tools',
  resources: 'Resources',
  prompts: 'Prompts',
  activity: 'Activity',
};

/** The workspace route's `validateSearch`: the open tab. */
export const validateWorkspaceSearch = tabSearch(WORKSPACE_TABS);

/** The MCP Servers page's tabs, the default first: the servers, and the registries they are installed from. */
export const SERVERS_PAGE_TABS = ['servers', 'registries'] as const;
export type ServersPageTab = (typeof SERVERS_PAGE_TABS)[number];

/** What each of the MCP Servers page's tabs is called. */
export const SERVERS_PAGE_TAB_LABELS: Readonly<Record<ServersPageTab, string>> = {
  servers: 'Servers',
  registries: 'Registries',
};

/** The MCP Servers route's `validateSearch`: the open tab. */
export const validateServersSearch = tabSearch(SERVERS_PAGE_TABS);
