// The words of the app as a whole: the parts an install switches on and off.

/** A part of the app that can be switched off. Agents need both of the others. */
export const Feature = {
  /** `/v1`: every provider's models. */
  Models: 'models',
  /** `/mcp/w/<workspace>`: a workspace's servers' tools. */
  Tools: 'tools',
  /** `/agents`, root `/mcp`, `/workers` and `/runs`: tasks run on workers. */
  Agents: 'agents',
} as const;
export type Feature = (typeof Feature)[keyof typeof Feature];
