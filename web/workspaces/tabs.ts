/** A workspace page's tabs, the default first: what it is, what its apps may run, how they call, and the runs they started. */
export const WORKSPACE_TABS = ['overview', 'agents', 'keys', 'runs'] as const;

/** One of a workspace page's tabs. */
export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

/** What each of a workspace page's tabs is called. */
export const WORKSPACE_TAB_LABELS: Readonly<Record<WorkspaceTab, string>> = {
  overview: 'Overview',
  agents: 'Agents',
  keys: 'Keys',
  runs: 'Runs',
};
