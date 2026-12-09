// The parts of the app an install switches on and off, and what each switch allows. The server holds the same rules
// (`server/app/features.ts`) and refuses a set that breaks them; these say why a switch is disabled before it is pressed.

/** A part of the app that can be switched off. */
export const Feature = {
  Models: 'models',
  Tools: 'tools',
  Agents: 'agents',
} as const;
export type Feature = (typeof Feature)[keyof typeof Feature];

/** Which parts are on. */
export type Features = Readonly<Record<Feature, boolean>>;

/** Every part on: what a page draws before the shell has read the switches. */
export const ALL_FEATURES_ON: Features = Object.freeze({ models: true, tools: true, agents: true });

/** The parts in the order General lists them, each with its name and what it is. */
export const FEATURE_PARTS = [
  { feature: Feature.Models, label: 'Models', description: 'Every provider’s models at /v1, for OpenAI clients.' },
  {
    feature: Feature.Tools,
    label: 'Tools',
    description: 'Each workspace’s MCP servers’ tools at /mcp/w/<workspace>, for MCP clients.',
  },
  {
    feature: Feature.Agents,
    label: 'Agents',
    description: 'Tasks run on workers with a workspace’s tools, at /agents and /mcp. Needs models and tools.',
  },
] as const;

/**
 * Whether something that belongs to some parts is shown.
 *
 * @param features - What is on.
 * @param shownWith - The parts it belongs to; empty for something every install shows.
 * @returns true when it belongs to no part, or one of its parts is on.
 */
export function isShownWith(features: Features, shownWith: readonly Feature[]): boolean {
  return shownWith.length === 0 || shownWith.some((feature) => features[feature]);
}

/**
 * Whether the workspaces are shown: they hold the tools and the agents, so with both off there is nothing in them.
 *
 * @param features - What is on.
 * @returns true while tools or agents is on.
 */
export function hasWorkspaces(features: Features): boolean {
  return features.tools || features.agents;
}

/**
 * Says why a part's switch can't be pressed now.
 *
 * @param features - What is on.
 * @param feature - The part whose switch it is.
 * @returns The reason, or null when it can be pressed.
 */
export function switchBlocked(features: Features, feature: Feature): string | null {
  const isOn = features[feature];
  const onCount = Object.values(features).filter(Boolean).length;
  if (isOn && onCount === 1) {
    return 'One part stays on.';
  }
  const isNeededByAgents = feature !== Feature.Agents && features.agents;
  if (isOn && isNeededByAgents) {
    return 'Agents use it: turn agents off first.';
  }
  const lacksWhatAgentsNeed = feature === Feature.Agents && !isOn && !(features.models && features.tools);
  if (lacksWhatAgentsNeed) {
    return 'Turn models and tools on first.';
  }
  return null;
}
