// The Agents area's keys that are not a list with its records under it. Each sits beside the lists, never under
// one, so no record id can match it.

/** The models the workers offer, which the Model field picks from. Stale once a worker or a provider changes. */
export const MODEL_CHOICES_KEY = ['agent-router', 'model-choices'] as const;

/** Every workspace by name, which an agent can be offered in. Stale once a workspace is made, renamed or deleted. */
export const WORKSPACE_CHOICES_KEY = ['agent-router', 'workspace-choices'] as const;
