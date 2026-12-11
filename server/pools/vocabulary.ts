// The words of a pool, as stored and served.

/** How a pool picks the target of a request that no sticky key decides. */
export const PoolStrategy = {
  /** The target with the fewest requests in flight; the first in the pool's order on a tie. */
  LeastBusy: 'least_busy',
  /** Each target in turn, in the pool's order. */
  RoundRobin: 'round_robin',
  /** Any target, at random. */
  Random: 'random',
} as const;
export type PoolStrategy = (typeof PoolStrategy)[keyof typeof PoolStrategy];

/** Whether requests that share a key go to the same target. */
export const PoolAffinity = {
  /** They do: a request's key ranks the targets, and the top one that has room takes it. */
  Sticky: 'sticky',
  /** They don't: every request is placed by the strategy. */
  None: 'none',
} as const;
export type PoolAffinity = (typeof PoolAffinity)[keyof typeof PoolAffinity];

/** How the last request sent to a target went. Computed, never stored. */
export const TargetOutcome = {
  /** Answered with anything but a 5xx or a 429. */
  Ok: 'ok',
  /** Answered with a 5xx or a 429, or the provider could not be reached or took too long. */
  Failed: 'failed',
} as const;
export type TargetOutcome = (typeof TargetOutcome)[keyof typeof TargetOutcome];
