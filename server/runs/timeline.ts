import { asc, eq } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { runEvents } from '../db/tables/run-events.ts';
import type { RunEventRow } from '../tasks/live.ts';

/** The kinds that stream a token at a time, which a stretch of is one thing said. */
const STREAMED_KINDS: ReadonlySet<string> = new Set(['thinking', 'output']);

/** An event's data, as far as folding reads it. */
interface StreamedData {
  text?: unknown;
  exchange?: unknown;
  via?: unknown;
}

/**
 * Reads the fields folding compares, from an event's stored data.
 *
 * @param data - The event's data, as the worker sent it.
 * @returns Its data as a record, or null when it is not one.
 */
function streamedOf(data: unknown): StreamedData | null {
  return typeof data === 'object' && data !== null ? (data as StreamedData) : null;
}

/**
 * Whether an event came from a run nested inside this one, which folding keeps apart.
 *
 * @param data - The event's data.
 * @returns true when its `via` names a run.
 */
function isNested(data: StreamedData): boolean {
  return Array.isArray(data.via) && data.via.length > 0;
}

/**
 * Joins each stretch of `thinking` or `output` events of one exchange into one event, as agent-core's `fold` does,
 * so a run is read in blocks rather than tokens.
 *
 * @param rows - The run's events, in `seq` order.
 * @returns One event per block: a joined one carries the text of the stretch and the `seq` of its last event, so a
 * client following live events after it picks up exactly where it ends.
 */
export function foldEvents(rows: readonly RunEventRow[]): RunEventRow[] {
  const folded: RunEventRow[] = [];
  for (const row of rows) {
    const data = streamedOf(row.data);
    const last = folded.at(-1);
    const lastData = last === undefined ? null : streamedOf(last.data);
    const isStreamed = STREAMED_KINDS.has(row.kind) && data !== null && !isNested(data);
    const continues =
      isStreamed &&
      last !== undefined &&
      lastData !== null &&
      last.kind === row.kind &&
      !isNested(lastData) &&
      (lastData.exchange ?? '') === (data.exchange ?? '');
    if (continues) {
      const text = `${typeof lastData.text === 'string' ? lastData.text : ''}${typeof data.text === 'string' ? data.text : ''}`;
      folded[folded.length - 1] = { ...last, seq: row.seq, data: { ...lastData, text } };
    } else {
      folded.push(row);
    }
  }
  return folded;
}

/**
 * Reads a run's events, folded.
 *
 * @param db - The database.
 * @param runId - The run.
 * @returns Its events in order, each stretch of streamed text joined into one.
 */
export async function readTimeline(db: DB, runId: string): Promise<RunEventRow[]> {
  const rows = await db
    .select({
      runId: runEvents.runId,
      seq: runEvents.seq,
      kind: runEvents.kind,
      data: runEvents.data,
      createdAt: runEvents.createdAt,
    })
    .from(runEvents)
    .where(eq(runEvents.runId, runId))
    .orderBy(asc(runEvents.seq));
  return foldEvents(rows);
}
