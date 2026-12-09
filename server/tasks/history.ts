import { badInput } from '@cubicecho/server-kit/graphql';
import { and, asc, desc, eq, getColumns, gt, inArray, isNull, lt, or, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client.ts';
import { type Run, runs } from '../db/tables/runs.ts';
import { type TaskMessage, taskMessages } from '../db/tables/task-messages.ts';
import { TASK_HISTORY_DEFAULTS } from '../defaults.ts';

// A task's history, a page at a time: its runs, newest first by page and oldest first within one, and the messages
// that go with them. A message a run's finish stored goes with that run. A prompt (no run) goes with the page of the
// first run that was handed it, or with the newest page while no run has been.

/** One page of a task's history. */
export interface TaskHistory {
  /** The page's runs, oldest first. */
  runs: Run[];
  /** The messages its runs stored, and the prompts that came before them, by seq. */
  messages: TaskMessage[];
  /** The cursor of the next, older page; null when there is none. */
  before: string | null;
  /** Whether there are older runs. */
  hasMore: boolean;
}

/** Where the next, older page starts. */
interface HistoryCursor {
  /** The oldest shown run's start, to the microsecond, as an ISO timestamp. */
  startedAt: string;
  /** The oldest shown run's id, which orders runs that started in the same moment. */
  id: string;
  /** The older page's prompts have a seq below this. */
  seq: number;
}

/** What a cursor must hold. */
const HISTORY_CURSOR = z.object({ startedAt: z.iso.datetime(), id: z.uuid(), seq: z.number().int().min(1) }).strict();

/** A run's start to the microsecond, which a JavaScript `Date` would cut to the millisecond. */
const exactStart = sql<string>`to_char(${runs.startedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/**
 * Writes a cursor.
 *
 * @param cursor - Where the next page starts.
 * @returns It, opaque: base64url JSON.
 */
function writeCursor(cursor: HistoryCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

/**
 * Reads a cursor this field wrote.
 *
 * @param before - The cursor.
 * @returns Where the page starts.
 * @throws BAD_USER_INPUT when it is not one this field wrote.
 */
export function readCursor(before: string): HistoryCursor {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(before, 'base64url').toString('utf8'));
  } catch {
    parsed = undefined;
  }
  const result = HISTORY_CURSOR.safeParse(parsed);
  if (!result.success) {
    throw badInput('That cursor is not one `history` gave. Pass the `before` of the page you have, or none.');
  }
  return result.data;
}

/**
 * How many runs a page has.
 *
 * @param limit - What the caller asked for, if anything.
 * @returns The page size, at most the largest.
 * @throws BAD_USER_INPUT when it is below 1.
 */
function pageSizeOf(limit: number | null | undefined): number {
  if (limit == null) {
    return TASK_HISTORY_DEFAULTS.runsPerPage;
  }
  if (limit < 1) {
    throw badInput('A page of history has at least one run.');
  }
  return Math.min(limit, TASK_HISTORY_DEFAULTS.maxRunsPerPage);
}

/**
 * Reads one page of a task's history.
 *
 * @param db - The database.
 * @param taskId - The task.
 * @param args - The cursor of the page before (newer than) this one, if any, and the page size.
 * @param args.before - The `before` a newer page gave; left out for the newest page.
 * @param args.limit - How many runs; the default when left out.
 * @returns The page.
 * @throws BAD_USER_INPUT for a cursor this field didn't write, or a limit below 1.
 *
 * @remarks
 * The page is the newest `limit` runs older than the cursor, by `(startedAt, id)`. Its prompts are those with a seq
 * above what the newest older run was handed (0 when there is none), and below the cursor's seq (no bound on the
 * newest page, so a reply still queued shows).
 */
export async function readHistory(
  db: DB,
  taskId: string,
  args: { before?: string | null; limit?: number | null },
): Promise<TaskHistory> {
  const cursor = args.before == null ? null : readCursor(args.before);
  const size = pageSizeOf(args.limit);
  const olderThanCursor: SQL | undefined =
    cursor === null
      ? undefined
      : sql`(${runs.startedAt}, ${runs.id}) < (${cursor.startedAt}::timestamptz, ${cursor.id}::uuid)`;
  // One more than the page: the newest of the older runs, whose handed seq bounds the page's prompts.
  const newestFirst = await db
    .select({ ...getColumns(runs), exactStart })
    .from(runs)
    .where(and(eq(runs.taskId, taskId), olderThanCursor))
    .orderBy(desc(runs.startedAt), desc(runs.id))
    .limit(size + 1);
  const shown = newestFirst.slice(0, size);
  const older = newestFirst.at(size);
  const oldest = shown.at(-1);
  const lowerSeq = older?.handedSeq ?? 0;
  const promptsInRange = and(
    isNull(taskMessages.runId),
    gt(taskMessages.seq, lowerSeq),
    cursor === null ? undefined : lt(taskMessages.seq, cursor.seq),
  );
  const messages = await db
    .select()
    .from(taskMessages)
    .where(
      and(
        eq(taskMessages.taskId, taskId),
        shown.length === 0
          ? promptsInRange
          : or(
              inArray(
                taskMessages.runId,
                shown.map((run) => run.id),
              ),
              promptsInRange,
            ),
      ),
    )
    .orderBy(asc(taskMessages.seq));
  const hasMore = older !== undefined && oldest !== undefined;
  return {
    runs: shown.map(({ exactStart: _exact, ...run }) => run).reverse(),
    messages,
    before: hasMore ? writeCursor({ startedAt: oldest.exactStart, id: oldest.id, seq: lowerSeq + 1 }) : null,
    hasMore,
  };
}
