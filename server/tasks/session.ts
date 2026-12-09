import { and, desc, eq } from 'drizzle-orm';
import type { DB, Transaction } from '../db/client.ts';
import { runs } from '../db/tables/runs.ts';
import { Harness } from '../runs/vocabulary.ts';

// A `claude` task's session lives in the Claude Code of the worker that ran its latest `claude` run: that worker may
// still hold it open, and its `~/.claude` has it to resume.

/** The task's latest `claude` run, as far as its session goes. */
export interface SessionRun {
  runId: string;
  /** The worker that ran it; null once that worker is deleted. */
  workerId: string | null;
  /** Null while it runs. */
  endedAt: Date | null;
}

/**
 * Finds the run whose worker holds a task's Claude Code session.
 *
 * @param db - The database, or a transaction.
 * @param taskId - The task.
 * @returns Its latest `claude` run, or undefined when it has none.
 */
export async function sessionRunOf(db: DB | Transaction, taskId: string): Promise<SessionRun | undefined> {
  const [run] = await db
    .select({ runId: runs.id, workerId: runs.workerId, endedAt: runs.endedAt })
    .from(runs)
    .where(and(eq(runs.taskId, taskId), eq(runs.harness, Harness.Claude)))
    .orderBy(desc(runs.startedAt), desc(runs.id))
    .limit(1);
  return run;
}
