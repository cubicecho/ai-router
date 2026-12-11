// The filters over a server's Activity tab: which method, and which outcome, as the query asks for them.

/** The methods a server's activity records, as the server names them. */
export const ACTIVITY_METHODS = ['tools/call', 'resources/read', 'prompts/get', 'completion/complete'] as const;
export type ActivityMethod = (typeof ACTIVITY_METHODS)[number];

/** The method filter's value when every method is shown. */
export const EVERY_METHOD = 'all' as const;
export type ActivityMethodChoice = ActivityMethod | typeof EVERY_METHOD;

/** Which outcomes the tab shows. */
export const ActivityOutcome = { All: 'all', Worked: 'worked', Failed: 'failed' } as const;
export type ActivityOutcome = (typeof ActivityOutcome)[keyof typeof ActivityOutcome];

/** What the tab is filtered by. */
export interface ActivityFilter {
  method: ActivityMethodChoice;
  outcome: ActivityOutcome;
}

/** The tab with nothing filtered. */
export const NO_ACTIVITY_FILTER: Readonly<ActivityFilter> = Object.freeze({
  method: EVERY_METHOD,
  outcome: ActivityOutcome.All,
});

/** The `ok` the query is asked with, by outcome: null for both. */
const OK_OF: Readonly<Record<ActivityOutcome, boolean | null>> = Object.freeze({
  all: null,
  worked: true,
  failed: false,
});

/**
 * Turns the filter into the query's variables.
 *
 * @param filter - The tab's filter.
 * @returns The method and `ok` to ask for, null where every one is shown.
 */
export function activityVariables({ method, outcome }: ActivityFilter): { method: string | null; ok: boolean | null } {
  return { method: method === EVERY_METHOD ? null : method, ok: OK_OF[outcome] };
}

/**
 * Tells whether any filter is set.
 *
 * @param filter - The tab's filter.
 * @returns True when a method or an outcome is picked.
 */
export function isActivityFiltered({ method, outcome }: ActivityFilter): boolean {
  return method !== NO_ACTIVITY_FILTER.method || outcome !== NO_ACTIVITY_FILTER.outcome;
}

/**
 * Reads the method filter's value back from a select, which hands it over as a string.
 *
 * @param value - The select's value.
 * @returns The method, or every method for a value that is none of them.
 */
export function methodChoiceOf(value: string): ActivityMethodChoice {
  return ACTIVITY_METHODS.find((method) => method === value) ?? EVERY_METHOD;
}
