// The words of a run and of what it runs on, as stored and served.

/** Where a run is in its life. */
export const RunStatus = {
  Running: 'running',
  /** The turn ended normally. */
  Completed: 'completed',
  /** The agent asked a person something. */
  NeedsYou: 'needs_you',
  Failed: 'failed',
  Cancelled: 'cancelled',
} as const;
export type RunStatus = (typeof RunStatus)[keyof typeof RunStatus];

/** What a run runs on. */
export const Harness = {
  /** Our own loop, with models from the space's providers. */
  AgentCore: 'agent-core',
  /** Claude Code in its terminal, on the person's plan. */
  Claude: 'claude',
} as const;
export type Harness = (typeof Harness)[keyof typeof Harness];
