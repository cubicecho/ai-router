// The words of a run and of what it runs on, as stored and served.

/** What a run runs on. The worker protocol owns the word list, so the app and the worker never disagree. */
export { Harness } from '../../protocol/worker.ts';

/** Where a run is in its life. */
export const RunStatus = {
  Running: 'running',
  /** The turn ended normally. */
  Completed: 'completed',
  /** The agent asked a person something. */
  NeedsYou: 'needs_you',
  /** Its worker reported a failure, its worker went away, or it ran past the time limit. */
  Failed: 'failed',
  /** A person stopped it. Its `ended_at` stays null until its worker reports the finish, or goes away. */
  Cancelled: 'cancelled',
} as const;
export type RunStatus = (typeof RunStatus)[keyof typeof RunStatus];
