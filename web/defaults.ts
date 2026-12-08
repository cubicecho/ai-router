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
