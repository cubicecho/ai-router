// Every query key the Agents area (agents, runs, workers, workspaces, keys) uses. Each starts with the upstream, and
// a key that starts with another is invalidated along with it.
import type { RunFilters } from '@/__generated__/agent-router';

/** The upstream every key here starts with. */
const UPSTREAM = 'agent-router';

/** The models the workers offer, which the Model field picks from. Stale once a worker or a provider changes. */
export const MODEL_CHOICES_KEY = [UPSTREAM, 'model-choices'] as const;

/** Every workspace by name, which an agent can be offered in. Stale once a workspace is made, renamed or deleted. */
export const WORKSPACE_CHOICES_KEY = [UPSTREAM, 'workspace-choices'] as const;

/** The area's query keys. The two choice lists sit beside the lists, never under one, so no record id can match them. */
export const agentKeys = {
  agents: [UPSTREAM, 'agents'] as const,
  agent: (id: string) => [UPSTREAM, 'agents', id] as const,
  workspaces: [UPSTREAM, 'workspaces'] as const,
  workspace: (id: string) => [UPSTREAM, 'workspaces', id] as const,
  workspaceAgents: (id: string) => [UPSTREAM, 'workspaces', id, 'agents'] as const,
  workers: [UPSTREAM, 'workers'] as const,
  providers: [UPSTREAM, 'providers'] as const,
  providerModels: [UPSTREAM, 'providers', 'models'] as const,
  runs: [UPSTREAM, 'runs'] as const,
  run: (id: string) => [UPSTREAM, 'runs', id] as const,
  runPage: (where: RunFilters, limit: number, offset: number) => [UPSTREAM, 'runs', where, limit, offset] as const,
  runSessions: (workspaceId: string | undefined, agentName: string | undefined, page: number) =>
    [UPSTREAM, 'runs', 'sessions', workspaceId, agentName, page] as const,
  runFilterChoices: [UPSTREAM, 'runs', 'filter-choices'] as const,
  modelChoices: MODEL_CHOICES_KEY,
  workspaceChoices: WORKSPACE_CHOICES_KEY,
};

/** What a change to an agent makes stale: the agents, and the workspaces that offer them. */
export const AGENT_CHANGE_KEYS = [agentKeys.agents, agentKeys.workspaces] as const;

/** What a change to a worker makes stale: the workers, and the workspaces they serve. */
export const WORKER_CHANGE_KEYS = [agentKeys.workers, agentKeys.workspaces] as const;

/** What a change to a provider makes stale: the providers, and the models the Model field offers. */
export const PROVIDER_CHANGE_KEYS = [agentKeys.providers, agentKeys.modelChoices] as const;

/** What a change to a workspace makes stale: the workspaces, and the names an agent can be offered in. */
export const WORKSPACE_CHANGE_KEYS = [agentKeys.workspaces, agentKeys.workspaceChoices] as const;
