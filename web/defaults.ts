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

/** How the Servers page keeps up with what each server is doing: the runtime has no subscription, so it asks again. */
export interface ServersPageSettings {
  /** How often it asks for the servers and their runtime again, in seconds. */
  pollSeconds: number;
}

/** The Servers page's defaults. */
export const SERVERS_PAGE_DEFAULTS: Readonly<ServersPageSettings> = Object.freeze({
  pollSeconds: 5,
});

/** How the Pools page keeps up with each target's load: it is kept in the server's memory, so it asks again. */
export interface PoolsPageSettings {
  /** How often an opened pool asks for its targets' load again, in seconds. */
  loadPollSeconds: number;
}

/** The Pools page's defaults. */
export const POOLS_PAGE_DEFAULTS: Readonly<PoolsPageSettings> = Object.freeze({
  loadPollSeconds: 2,
});

/** How a server's Activity tab keeps up: its calls have no subscription, so it asks again. */
export interface ServerActivitySettings {
  /** How often it asks for the server's activity again, in seconds. */
  pollSeconds: number;
}

/** The Activity tab's defaults. */
export const SERVER_ACTIVITY_DEFAULTS: Readonly<ServerActivitySettings> = Object.freeze({
  pollSeconds: 3,
});

/** How the sidebar's status line keeps up. */
export interface StatusLineSettings {
  /** How often it asks again how many workers are online, in seconds. */
  workersPollSeconds: number;
}

/** The status line's defaults. */
export const STATUS_LINE_DEFAULTS: Readonly<StatusLineSettings> = Object.freeze({
  workersPollSeconds: 15,
});

/** What the usage cards cover. */
export interface UsageCardSettings {
  /** How many days of `/v1` usage the Providers page and a workspace's General tab add up, today included. */
  days: number;
}

/** The usage cards' defaults. */
export const USAGE_CARD_DEFAULTS: Readonly<UsageCardSettings> = Object.freeze({
  days: 30,
});
