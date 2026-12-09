import { mergeLive, type StoredRunEvent } from '@/runs/timeline';

// The task page reads a task's history a page at a time, newest page first (`Task.history`), and draws the pages it
// has as one story, oldest first. Events that arrive live belong to the newest page: only its runs can still be
// running.

/** One page of history, as far as joining pages reads it. */
export interface HistoryPage<R extends { id: string }, M extends { id: string; seq: number }> {
  /** Its runs, oldest first. */
  runs: readonly R[];
  /** Its messages, by seq. */
  messages: readonly M[];
}

/** The pages joined. */
export interface JoinedHistory<R, M> {
  /** Every run read, oldest first, each once. */
  runs: R[];
  /** Every message read, by seq, each once. */
  messages: M[];
}

/**
 * Joins the pages read into one history.
 *
 * @typeParam R - A run's shape.
 * @typeParam M - A message's shape.
 * @param pages - The pages, newest first, as the infinite query holds them.
 * @returns Their runs oldest first and their messages by seq, each once: a page read again while an older one was
 * not yet may repeat a run.
 */
export function joinHistory<R extends { id: string }, M extends { id: string; seq: number }>(
  pages: readonly HistoryPage<R, M>[],
): JoinedHistory<R, M> {
  const runs = new Map<string, R>();
  const messages = new Map<string, M>();
  for (const page of [...pages].reverse()) {
    for (const run of page.runs) {
      runs.set(run.id, run);
    }
    for (const message of page.messages) {
      messages.set(message.id, message);
    }
  }
  return { runs: [...runs.values()], messages: [...messages.values()].sort((a, b) => a.seq - b.seq) };
}

/**
 * Adds what arrived live to the newest page's runs.
 *
 * @typeParam R - A run's shape.
 * @typeParam M - A message's shape.
 * @param pages - The pages, newest first.
 * @param liveByRun - Events that arrived since the pages were read, by run.
 * @returns The pages, the newest with each run's timeline and its live events joined.
 */
export function mergeIntoNewest<
  R extends { id: string; timeline: readonly StoredRunEvent[] },
  M extends { id: string; seq: number },
>(pages: readonly HistoryPage<R, M>[], liveByRun: ReadonlyMap<string, readonly StoredRunEvent[]>): HistoryPage<R, M>[] {
  const [newest, ...older] = pages;
  if (newest === undefined) {
    return [];
  }
  const runs = newest.runs.map((run) => {
    const live = liveByRun.get(run.id);
    return live === undefined ? run : { ...run, timeline: mergeLive(run.timeline, live) };
  });
  return [{ ...newest, runs }, ...older];
}

/**
 * The runs some live events came from that the newest page doesn't have: runs that started since it was read.
 *
 * @param newest - The newest page's runs, or none before it is read.
 * @param runIds - The runs the events came from.
 * @returns Each run not on the page, once.
 */
export function runsNotRead(newest: readonly { id: string }[], runIds: readonly string[]): string[] {
  const read = new Set(newest.map((run) => run.id));
  return [...new Set(runIds.filter((runId) => !read.has(runId)))];
}

/**
 * A run's number among all the task's runs, when only the newest are read.
 *
 * @param index - Its place among the runs read, oldest first, from 0.
 * @param readCount - How many runs are read.
 * @param total - How many runs the task has.
 * @returns Its number, from 1.
 */
export function runNumber(index: number, readCount: number, total: number): number {
  return Math.max(total, readCount) - readCount + index + 1;
}
