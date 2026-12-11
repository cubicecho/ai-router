import { and, desc, eq, inArray } from 'drizzle-orm';
import { SESSION_HARNESSES } from '../../protocol/worker.ts';
import type { DB, Transaction } from '../db/client.ts';
import { runs } from '../db/tables/runs.ts';

// A `claude` or `opencode` task's session lives on the worker that ran its latest run on that harness
// (`SESSION_HARNESSES`): that worker has it to resume, and may still hold a Claude Code open on it.

/** The task's latest run on a harness that keeps its session on the worker. */
export interface SessionRun {
  runId: string;
  /** The worker that ran it; null once that worker is deleted. */
  workerId: string | null;
  /** Null while it runs. */
  endedAt: Date | null;
}

/**
 * Finds the run whose worker holds a task's session.
 *
 * @param db - The database, or a transaction.
 * @param taskId - The task.
 * @returns Its latest `claude` or `opencode` run, or undefined when it has none.
 */
export async function sessionRunOf(db: DB | Transaction, taskId: string): Promise<SessionRun | undefined> {
  const [run] = await db
    .select({ runId: runs.id, workerId: runs.workerId, endedAt: runs.endedAt })
    .from(runs)
    .where(and(eq(runs.taskId, taskId), inArray(runs.harness, [...SESSION_HARNESSES])))
    .orderBy(desc(runs.startedAt), desc(runs.id))
    .limit(1);
  return run;
}
