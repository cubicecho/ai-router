import { isRecord } from '@/lib/is-record';

/**
 * One thing a run did: agent-core's `RunEvent`, as the `runEvents` subscription sends it live, or a stretch of them
 * folded into one as `run_events` stores it. Only the fields the timeline reads.
 */
export interface TimelineEvent {
  seq: number;
  /** Epoch milliseconds. */
  at: number;
  kind: string;
  text: string;
  name: string;
  id?: string | null | undefined;
  exchange: string;
  ok: boolean | null;
  usage?: unknown;
  level?: string | null | undefined;
  link?: unknown;
  /** Where it came from, when a run this one called said it: each run and call, outermost first. */
  via?: unknown;
  /** The form fields an answer filled in, on `elicit-answer`. */
  fields?: readonly string[] | null | undefined;
}

/** agent-core's `RunEventKind`, the kinds the timeline draws. Any other kind is drawn as a note. */
export const EventKind = {
  Exchange: 'exchange',
  Decision: 'decision',
  Turn: 'turn',
  Thinking: 'thinking',
  Output: 'output',
  ToolCall: 'tool-call',
  ToolResult: 'tool-result',
  Notice: 'notice',
  Input: 'input',
  Artifact: 'artifact',
  ServerLog: 'server-log',
  Elicit: 'elicit',
  ElicitAnswer: 'elicit-answer',
  Usage: 'usage',
  Done: 'done',
} as const;

/** What the run had spent by a usage event, and what that one turn spent. */
export interface UsageFigures {
  promptTokens: number;
  completionTokens: number;
  /** The turn that carried the report; null when the event said only the totals. */
  turn: { prompt: number; completion: number } | null;
}

/** A line a tool's server logged while its call ran. */
export interface ServerLogLine {
  level: string;
  text: string;
}

/** What kind of entry a timeline row is: one event's own kind, or what several were gathered into. */
export const EntryType = {
  Exchange: 'exchange',
  Decision: 'decision',
  Turn: 'turn',
  Thinking: 'thinking',
  Output: 'output',
  Tool: 'tool',
  Note: 'note',
  Input: 'input',
  Artifact: 'artifact',
  Log: 'log',
  Usage: 'usage',
  Done: 'done',
} as const;

/** What every timeline entry has. */
interface EntryBase {
  /** Stable across updates: the `seq` of the event that started it. */
  key: number;
  /** When it started, in epoch milliseconds. */
  at: number;
  /** The caller's exchange it is inside; empty for the run itself. */
  exchange: string;
}

/** One entry of the timeline: a run of streamed text gathered into one, a call joined to its result. */
export type TimelineEntry =
  | (EntryBase & { type: typeof EntryType.Exchange; name: string; text: string })
  | (EntryBase & { type: typeof EntryType.Decision; text: string })
  | (EntryBase & { type: typeof EntryType.Turn; text: string })
  | (EntryBase & { type: typeof EntryType.Thinking; text: string })
  | (EntryBase & { type: typeof EntryType.Output; text: string })
  | (EntryBase & {
      type: typeof EntryType.Tool;
      name: string;
      callId: string | null;
      args: string;
      /** Null until the result arrives. */
      result: string | null;
      ok: boolean | null;
      logs: ServerLogLine[];
      /** What the server said while the call ran: a called agent's steps, one line each. */
      progress: string[];
      /** The run a called agent ran the call as, or null for any other tool. */
      calledRunId: string | null;
      /** What the agent this call ran did, as its own timeline's events. */
      nested: TimelineEvent[];
    })
  | (EntryBase & { type: typeof EntryType.Note; kind: string; text: string })
  | (EntryBase & { type: typeof EntryType.Input; text: string })
  | (EntryBase & { type: typeof EntryType.Artifact; name: string; text: string; uri: string | null })
  | (EntryBase & { type: typeof EntryType.Log; name: string; level: string; text: string })
  | (EntryBase & { type: typeof EntryType.Usage; usage: UsageFigures })
  | (EntryBase & { type: typeof EntryType.Done; ok: boolean; text: string; name: string });

/** A tool entry. */
export type ToolEntry = Extract<TimelineEntry, { type: typeof EntryType.Tool }>;

/** Where the router records a run: a called agent's notice links to its run there. */
const RUN_RECORD_PATH = '/runs/';

/**
 * Reads a number, if it is one.
 *
 * @param value - Anything.
 * @returns The number, or 0.
 */
function numberOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Reads a usage event's figures. The event's `usage` is JSON on the wire, so each field is read on its own.
 *
 * @param usage - The event's `usage`.
 * @returns The figures, or null when it carried none.
 */
export function usageOf(usage: unknown): UsageFigures | null {
  if (!isRecord(usage)) {
    return null;
  }
  const turn = isRecord(usage.turn)
    ? { prompt: numberOf(usage.turn.prompt), completion: numberOf(usage.turn.completion) }
    : null;
  return { promptTokens: numberOf(usage.promptTokens), completionTokens: numberOf(usage.completionTokens), turn };
}

/**
 * Reads an artifact's address.
 *
 * @param link - The event's `link`.
 * @returns Its `uri`, or null.
 */
function uriOf(link: unknown): string | null {
  return isRecord(link) && typeof link.uri === 'string' ? link.uri : null;
}

/**
 * Reads the call a nested event is filed under, and the event as that call's own timeline sees it.
 *
 * @param event - An event.
 * @returns The outermost hop's call, and the event with that hop taken off; null for the run's own event.
 */
function nestedHop(event: TimelineEvent): { callId: string; inner: TimelineEvent } | null {
  if (!Array.isArray(event.via)) {
    return null;
  }
  const via: unknown[] = event.via;
  const [hop, ...rest] = via;
  if (!isRecord(hop) || typeof hop.callId !== 'string') {
    return null;
  }
  return { callId: hop.callId, inner: { ...event, via: rest } };
}

/**
 * Puts events in order and drops repeats, as a client that reconnects or reads stored events after live ones may
 * receive them twice.
 *
 * @param events - Events in any order, perhaps repeated.
 * @returns Each `seq` once, oldest first.
 */
export function orderedEvents<T extends { seq: number }>(events: readonly T[]): T[] {
  const bySeq = new Map<number, T>();
  for (const event of events) {
    bySeq.set(event.seq, event);
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

/**
 * Finds the call a result or a log line belongs to: the one with its id, or else the latest of that name still open.
 *
 * @param calls - Every call so far, oldest first.
 * @param event - The result or the log line.
 * @param isOpenOnly - Whether to match only a call with no result yet.
 * @returns The call, or undefined.
 */
function callFor(calls: readonly ToolEntry[], event: TimelineEvent, isOpenOnly: boolean): ToolEntry | undefined {
  const id = event.id ?? null;
  for (let index = calls.length - 1; index >= 0; index -= 1) {
    const call = calls[index];
    if (call === undefined || (isOpenOnly && call.result !== null)) {
      continue;
    }
    if (id === null ? call.name === event.name : call.callId === id) {
      return call;
    }
  }
  return undefined;
}

/**
 * Builds the timeline from a run's events: streamed text gathered into one entry per run of it, each tool call
 * joined to its result, its server's log lines and progress, and the run of an agent it called with that run's
 * events, and the rest one entry each.
 *
 * @param events - The run's events, in any order, perhaps repeated.
 * @returns The entries, oldest first.
 */
export function timelineOf(events: readonly TimelineEvent[]): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  const calls: ToolEntry[] = [];
  for (const event of orderedEvents(events)) {
    const hop = nestedHop(event);
    if (hop !== null) {
      const caller = calls.findLast((call) => call.callId === hop.callId);
      // A called run's event never lands in the caller's own entries, whatever its kind.
      caller?.nested.push(hop.inner);
      continue;
    }
    const base = { key: event.seq, at: event.at, exchange: event.exchange };
    const last = entries.at(-1);
    switch (event.kind) {
      case EventKind.Thinking:
      case EventKind.Output: {
        const type = event.kind === EventKind.Thinking ? EntryType.Thinking : EntryType.Output;
        if (last !== undefined && last.type === type && last.exchange === event.exchange) {
          last.text += event.text;
        } else if (event.text !== '') {
          entries.push({ ...base, type, text: event.text });
        }
        break;
      }
      case EventKind.ToolCall: {
        const call: ToolEntry = {
          ...base,
          type: EntryType.Tool,
          name: event.name,
          callId: event.id ?? null,
          args: event.text,
          result: null,
          ok: null,
          logs: [],
          progress: [],
          calledRunId: null,
          nested: [],
        };
        calls.push(call);
        entries.push(call);
        break;
      }
      case EventKind.ToolResult: {
        const call = callFor(calls, event, true);
        if (call === undefined) {
          entries.push({ ...base, type: EntryType.Note, kind: event.kind, text: `${event.name}: ${event.text}` });
        } else {
          call.result = event.text;
          call.ok = event.ok;
        }
        break;
      }
      case EventKind.ServerLog: {
        const level = event.level ?? 'info';
        const call = callFor(calls, event, false);
        if (call === undefined) {
          entries.push({ ...base, type: EntryType.Log, name: event.name, level, text: event.text });
        } else {
          call.logs.push({ level, text: event.text });
        }
        break;
      }
      case EventKind.Notice: {
        // A notice with a call's id is what the call's server said while it ran.
        const call = event.id === null || event.id === undefined ? undefined : callFor(calls, event, false);
        const uri = uriOf(event.link);
        if (call === undefined) {
          entries.push({ ...base, type: EntryType.Note, kind: event.kind, text: event.text });
        } else if (uri?.startsWith(RUN_RECORD_PATH)) {
          call.calledRunId = uri.slice(RUN_RECORD_PATH.length);
        } else {
          call.progress.push(event.text);
        }
        break;
      }
      case EventKind.Elicit:
      case EventKind.ElicitAnswer: {
        const filled = event.fields?.length ? ` (${event.fields.join(', ')})` : '';
        const line = event.kind === EventKind.Elicit ? `Asked: ${event.text}` : `Answered: ${event.text}${filled}`;
        const call = event.id === null || event.id === undefined ? undefined : callFor(calls, event, false);
        if (call === undefined) {
          entries.push({ ...base, type: EntryType.Note, kind: event.kind, text: line });
        } else {
          call.progress.push(line);
        }
        break;
      }
      case EventKind.Usage: {
        const usage = usageOf(event.usage);
        if (usage !== null) {
          entries.push({ ...base, type: EntryType.Usage, usage });
        }
        break;
      }
      case EventKind.Exchange:
        entries.push({ ...base, type: EntryType.Exchange, name: event.name, text: event.text });
        break;
      case EventKind.Decision:
        entries.push({ ...base, type: EntryType.Decision, text: event.text });
        break;
      case EventKind.Turn:
        entries.push({ ...base, type: EntryType.Turn, text: event.text });
        break;
      case EventKind.Input:
        entries.push({ ...base, type: EntryType.Input, text: event.text });
        break;
      case EventKind.Artifact:
        entries.push({ ...base, type: EntryType.Artifact, name: event.name, text: event.text, uri: uriOf(event.link) });
        break;
      case EventKind.Done:
        entries.push({ ...base, type: EntryType.Done, ok: event.ok === true, text: event.text, name: event.name });
        break;
      default:
        entries.push({ ...base, type: EntryType.Note, kind: event.kind, text: event.text });
    }
  }
  return entries;
}
