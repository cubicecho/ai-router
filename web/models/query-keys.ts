// Every query key the Models area uses. Each starts with the upstream, and a key that starts with another is
// invalidated along with it.

/** The upstream every key here starts with. */
const UPSTREAM = 'llm-router';

/** The area's query keys. */
export const llmKeys = {
  providers: [UPSTREAM, 'providers'] as const,
  provider: (id: string) => [UPSTREAM, 'providers', id] as const,
  providerModels: (id: string) => [UPSTREAM, 'providers', id, 'models'] as const,
  pools: [UPSTREAM, 'pools'] as const,
  pool: (id: string) => [UPSTREAM, 'pools', id] as const,
  poolLoad: (id: string) => [UPSTREAM, 'pools', id, 'load'] as const,
  workspaces: [UPSTREAM, 'workspaces'] as const,
  workspace: (id: string) => [UPSTREAM, 'workspaces', id] as const,
  workspaceModels: (id: string) => [UPSTREAM, 'workspaces', id, 'models'] as const,
  usage: [UPSTREAM, 'usage'] as const,
  status: [UPSTREAM, 'status'] as const,
};

/**
 * What a change to a provider makes stale: the providers and their models, the pools that target it, the workspaces
 * it is a member of, and the router's counts.
 */
export const PROVIDER_CHANGE_KEYS = [llmKeys.providers, llmKeys.pools, llmKeys.workspaces, llmKeys.status] as const;

/** What a change to a pool makes stale: the pools and their load, and the workspaces that serve it. */
export const POOL_CHANGE_KEYS = [llmKeys.pools, llmKeys.workspaces] as const;

/** What a change to a workspace makes stale: the workspaces and their models, and the router's counts. */
export const WORKSPACE_CHANGE_KEYS = [llmKeys.workspaces, llmKeys.status] as const;
