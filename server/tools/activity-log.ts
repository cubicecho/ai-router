import { performance } from 'node:perf_hooks';
import type { ToolsSettings } from '../defaults.ts';
import { ActivityMethod, type ActivityVia } from '../servers/vocabulary.ts';

// A server's activity log: its newest calls through the tools door, kept in memory only and lost on restart. Each
// value is a detached copy, capped in size. Only what a call carried is kept, never the server's row, so its sealed
// env and headers are never in it.

/** What an entry keeps in place of a value that can't be written as JSON. */
const UNSERIALIZABLE = '[unserializable]';

/** The first and last UTF-16 code units that open a surrogate pair. */
const HIGH_SURROGATE_FIRST = 0xd8_00;
const HIGH_SURROGATE_LAST = 0xdb_ff;

/** One call a server's activity log keeps. */
export interface ActivityEntry {
  /** Tells it from every other entry since the app started; a later call has a higher one. */
  id: number;
  /** When the call was made, ISO 8601. */
  at: string;
  via: ActivityVia;
  /** The slug of the workspace whose door it came through. Null for a try. */
  workspace: string | null;
  method: ActivityMethod;
  /** The tool's or prompt's name, or the resource's URI, as the server knows it. */
  target: string;
  /** Whether the server answered without an error; a tool's `isError` result is a failure. */
  ok: boolean;
  /** How long it took, in whole milliseconds, an instance's start included. */
  durationMs: number;
  /** What the server was asked, capped. */
  params: unknown;
  /** What it answered, capped. Null when it answered nothing. */
  result: unknown;
  /** Why it failed, capped. Null when it worked. */
  error: string | null;
}

/** What a caller says of one call: the log numbers and caps it. */
export type ActivityRecord = Omit<ActivityEntry, 'id'>;

/** Which entries a read answers. */
export interface ActivityFilter {
  /** At most this many, newest first. All that are kept when left out. */
  limit?: number | undefined;
  /** Only calls of this method. */
  method?: string | undefined;
  /** Only calls that worked, or only those that failed. */
  ok?: boolean | undefined;
}

/** What one call is recorded as, besides its outcome and timing. */
export type ActivityCall = Pick<ActivityRecord, 'via' | 'workspace' | 'method' | 'target' | 'params'>;

/** The outcome of a call, as an entry tells it. */
export type ActivityOutcome = Pick<ActivityRecord, 'ok' | 'result' | 'error'>;

/** Every server's newest calls. */
export interface ActivityLog {
  /** Adds a call to its server's log, dropping the oldest past the cap. */
  record(serverId: string, record: ActivityRecord): void;
  /**
   * Runs a call and records it on its server: its params, its result or error, and how long it took. A failure is
   * recorded and thrown on as it was. `judge` tells the outcome of an answer, by default {@link answerOutcome}.
   *
   * @returns What the call answered.
   */
  track<T>(
    serverId: string,
    call: ActivityCall,
    run: () => Promise<T>,
    judge?: (answer: T) => ActivityOutcome,
  ): Promise<T>;
  /**
   * Reads a server's calls.
   *
   * @returns Its entries that pass the filter, newest first; empty for a server with none.
   */
  list(serverId: string, filter?: ActivityFilter): ActivityEntry[];
  /**
   * Forgets a server's calls.
   *
   * @returns How many there were.
   */
  clear(serverId: string): number;
}

/** What the log is sized by. */
export type ActivitySettings = Pick<ToolsSettings, 'activityEntries' | 'activityValueChars'>;

/**
 * Words what was thrown.
 *
 * @param error - What was thrown.
 * @returns Its message.
 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Caps a string, never splitting a surrogate pair, and says how long it was.
 *
 * @param value - The string.
 * @param maxChars - The most UTF-16 code units kept.
 * @returns It unchanged when it fits, otherwise its head and a marker.
 */
export function capString(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value;
  }
  const last = value.charCodeAt(maxChars - 1);
  const isHighSurrogate = last >= HIGH_SURROGATE_FIRST && last <= HIGH_SURROGATE_LAST;
  const end = isHighSurrogate ? maxChars - 1 : maxChars;
  return `${value.slice(0, end)}… [truncated, ${value.length} chars]`;
}

/**
 * Copies a value into an entry, detached from the caller's and capped.
 *
 * @param value - The value.
 * @param maxChars - The most characters of JSON kept.
 * @returns A JSON copy; its JSON cut short, as a string, when that is too long; null for nothing.
 */
export function capValue(value: unknown, maxChars: number): unknown {
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    return UNSERIALIZABLE;
  }
  if (json === undefined) {
    return null;
  }
  return json.length > maxChars ? capString(json, maxChars) : JSON.parse(json);
}

/**
 * Tells whether a server's answer is a tool's own error, and words it.
 *
 * @param method - The call's method: only a tool call's result can be an error.
 * @param result - What the server answered.
 * @returns Its outcome.
 */
export function answerOutcome(method: ActivityMethod, result: unknown): ActivityOutcome {
  const isToolError =
    method === ActivityMethod.ToolsCall &&
    typeof result === 'object' &&
    result !== null &&
    'isError' in result &&
    result.isError === true;
  if (!isToolError) {
    return { ok: true, result, error: null };
  }
  const content = 'content' in result && Array.isArray(result.content) ? result.content : [];
  const text = content
    .flatMap((block: unknown) =>
      typeof block === 'object' && block !== null && 'text' in block && typeof block.text === 'string'
        ? [block.text]
        : [],
    )
    .join('\n');
  return { ok: false, result, error: text === '' ? 'The tool answered with an error.' : text };
}

/**
 * Builds an empty activity log.
 *
 * @param settings - How many entries a server keeps, and how much of each value.
 * @param now - The clock a call's time is read from.
 * @returns The log.
 */
export function createActivityLog(
  { activityEntries, activityValueChars }: ActivitySettings,
  now: () => Date = () => new Date(),
): ActivityLog {
  const entries = new Map<string, ActivityEntry[]>();
  let lastId = 0;

  const record = (serverId: string, call: ActivityRecord): void => {
    lastId += 1;
    const kept = entries.get(serverId) ?? [];
    kept.push({
      ...call,
      id: lastId,
      target: capString(call.target, activityValueChars),
      params: capValue(call.params, activityValueChars),
      result: capValue(call.result, activityValueChars),
      error: call.error === null ? null : capString(call.error, activityValueChars),
    });
    if (kept.length > activityEntries) {
      kept.splice(0, kept.length - activityEntries);
    }
    entries.set(serverId, kept);
  };

  return {
    record,

    track: async (serverId, call, run, judge = (answer) => answerOutcome(call.method, answer)) => {
      const at = now().toISOString();
      const started = performance.now();
      const write = (outcome: ActivityOutcome): void =>
        record(serverId, { ...call, at, durationMs: Math.round(performance.now() - started), ...outcome });
      let answer: Awaited<ReturnType<typeof run>>;
      try {
        answer = await run();
      } catch (error) {
        write({ ok: false, result: null, error: messageOf(error) });
        throw error;
      }
      write(judge(answer));
      return answer;
    },

    list: (serverId, { limit, method, ok } = {}) => {
      const passing = [...(entries.get(serverId) ?? [])]
        .reverse()
        .filter((entry) => (method === undefined || entry.method === method) && (ok === undefined || entry.ok === ok));
      return limit === undefined ? passing : passing.slice(0, limit);
    },

    clear: (serverId) => {
      const count = entries.get(serverId)?.length ?? 0;
      entries.delete(serverId);
      return count;
    },
  };
}
