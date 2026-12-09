// The UI's tunable values, one group per concept they tune. Imports nothing.

/** How long the query cache keeps answers. */
export interface QueryCacheSettings {
  /** How long an unused answer stays cached, so a page returned to shows what it showed. */
  unusedMinutes: number;
}

/** The query cache's defaults. */
export const QUERY_CACHE_DEFAULTS: Readonly<QueryCacheSettings> = Object.freeze({
  unusedMinutes: 30,
});

/** How the Machines page keeps up: workers have no subscription, so it asks again. */
export interface MachinesPageSettings {
  /** How often it asks for the machines and their workers again, in seconds. */
  pollSeconds: number;
}

/** The Machines page's defaults. */
export const MACHINES_PAGE_DEFAULTS: Readonly<MachinesPageSettings> = Object.freeze({
  pollSeconds: 5,
});

/** How the UI follows the app's live subscriptions. */
export interface SubscriptionSettings {
  /** How long after a stream breaks or ends it is opened again. */
  reconnectMs: number;
}

/** The subscriptions' defaults. */
export const SUBSCRIPTION_DEFAULTS: Readonly<SubscriptionSettings> = Object.freeze({
  reconnectMs: 2000,
});

/** How the task pages read and show tasks. */
export interface TaskPageSettings {
  /** The most tasks the space page reads. */
  listLimit: number;
  /** The most messages the task page reads. */
  messageLimit: number;
  /**
   * The most runs the task page reads. Each brings its whole timeline, so this is what the server's cost limit bounds:
   * 500 is over it, 100 is under.
   */
  runLimit: number;
  /** How long after a `needs_you` run ends its kept-open Claude Code can still be attached to. */
  attachWindowMinutes: number;
}

/** The task pages' defaults. */
export const TASK_PAGE_DEFAULTS: Readonly<TaskPageSettings> = Object.freeze({
  listLimit: 200,
  messageLimit: 500,
  runLimit: 100,
  attachWindowMinutes: 10,
});
