import { and, eq, gt, isNull, max, ne, notInArray } from 'drizzle-orm';
import { RunError, type RunEventsBatch, type RunFinish, RunOutcome } from '../../protocol/worker.ts';
import type { Transaction } from '../db/client.ts';
import { runEvents } from '../db/tables/run-events.ts';
import { type Run, runs } from '../db/tables/runs.ts';
import { type Task, tasks } from '../db/tables/tasks.ts';
import { appendMessages } from '../tasks/conversation.ts';
import { type RunEventRow, topics } from '../tasks/live.ts';
import { publishTask, type TaskRuntime } from '../tasks/runtime.ts';
import { TaskStatus } from '../tasks/vocabulary.ts';
import { wakeWorkers } from '../tasks/wake.ts';
import { RunStatus } from './vocabulary.ts';

// What workers report about their runs, and how a run ends when its worker can't say.

/** Why the app ended a run its worker didn't finish. Kept as the run's `error`. */
export const RunEnd = {
  /** Its worker's channel stayed closed past the grace, or the app restarted and it never came back. */
  WorkerGone: 'its worker went away',
  /** Its worker said hello without it: the worker restarted and lost it. */
  WorkerLostIt: 'its worker no longer holds it',
} as const;
export type RunEnd = (typeof RunEnd)[keyof typeof RunEnd];

/** How each outcome leaves the run and its task. */
const ENDINGS: Readonly<Record<RunOutcome, { run: RunStatus; task: TaskStatus }>> = {
  [RunOutcome.Idle]: { run: RunStatus.Completed, task: TaskStatus.Idle },
  [RunOutcome.NeedsYou]: { run: RunStatus.NeedsYou, task: TaskStatus.NeedsYou },
  [RunOutcome.Failed]: { run: RunStatus.Failed, task: TaskStatus.Failed },
};
/** A run its worker stopped because the app cancelled it. */
const CANCELLED_ENDING = { run: RunStatus.Cancelled, task: TaskStatus.Cancelled } as const;

/**
 * Locks a run that is still open (its `ended_at` is null), with its task.
 *
 * @param tx - The transaction.
 * @param runId - The run.
 * @returns Both, or undefined when there is no such open run.
 */
export async function lockOpenRun(tx: Transaction, runId: string): Promise<{ run: Run; task: Task } | undefined> {
  const [run] = await tx
    .select()
    .from(runs)
    .where(and(eq(runs.id, runId), isNull(runs.endedAt)))
    .for('update');
  if (run === undefined) {
    return undefined;
  }
  const [task] = await tx.select().from(tasks).where(eq(tasks.id, run.taskId)).for('update');
  return task === undefined ? undefined : { run, task };
}

/**
 * Stores a batch of a run's events, numbered after the last, and publishes each.
 *
 * @param runtime - The runtime.
 * @param runId - The run.
 * @param batch - The events, in order.
 * @returns False when the run isn't open, so the door answers 404 and the worker stops sending.
 */
export async function addRunEvents(runtime: TaskRuntime, runId: string, batch: RunEventsBatch): Promise<boolean> {
  const stored = await runtime.db.transaction(async (tx) => {
    // Locks the run, so two batches never take one number.
    const [run] = await tx
      .select({ taskId: runs.taskId })
      .from(runs)
      .where(and(eq(runs.id, runId), isNull(runs.endedAt)))
      .for('update');
    if (run === undefined) {
      return undefined;
    }
    if (batch.events.length === 0) {
      return { taskId: run.taskId, rows: [] };
    }
    const [last] = await tx
      .select({ seq: max(runEvents.seq) })
      .from(runEvents)
      .where(eq(runEvents.runId, runId));
    const after = last?.seq ?? 0;
    const rows: RunEventRow[] = await tx
      .insert(runEvents)
      .values(batch.events.map((event, index) => ({ runId, seq: after + index + 1, kind: event.kind, data: event })))
      .returning();
    return { taskId: run.taskId, rows };
  });
  if (stored === undefined) {
    return false;
  }
  for (const row of stored.rows) {
    runtime.live.publish(topics.runEventsOf(stored.taskId), row);
  }
  return true;
}

/**
 * Ends a run as its worker reports: appends the messages it added, records its usage and session, and sets its
 * task's status from the outcome.
 *
 * @param runtime - The runtime.
 * @param runId - The run.
 * @param finish - How it ended.
 * @returns False when the run isn't open, so the door answers 404.
 *
 * @remarks
 * A run a person stopped is `cancelled` already, and so is its task: its finish keeps both so. A task that has moved
 * on since (retried, and claimed again) keeps its status, and the stale run's messages are not appended.
 */
export async function finishRun(runtime: TaskRuntime, runId: string, finish: RunFinish): Promise<boolean> {
  const done = await runtime.db.transaction(async (tx): Promise<Task | undefined | false> => {
    const open = await lockOpenRun(tx, runId);
    if (open === undefined) {
      return false;
    }
    const { run, task } = open;
    // Compared in SQL, against the row's own value: Postgres keeps microseconds and a JS Date only milliseconds, so the
    // run read back into JS would count as newer than itself.
    const [newer] = await tx
      .select({ id: runs.id })
      .from(runs)
      .where(
        and(
          eq(runs.taskId, task.id),
          ne(runs.id, run.id),
          gt(runs.startedAt, tx.select({ startedAt: runs.startedAt }).from(runs).where(eq(runs.id, run.id))),
        ),
      )
      .limit(1);
    const isCurrent = newer === undefined;
    if (isCurrent) {
      await appendMessages(tx, task.id, finish.messages, runId);
    }
    const isStopped = finish.outcome === RunOutcome.Failed && finish.error === RunError.Cancelled;
    const ending = isStopped ? CANCELLED_ENDING : ENDINGS[finish.outcome];
    const wasRunning = run.status === RunStatus.Running;
    await tx
      .update(runs)
      .set({
        ...(wasRunning
          ? { status: ending.run, error: finish.outcome === RunOutcome.Failed ? (finish.error ?? null) : null }
          : {}),
        usage: finish.usage ?? null,
        endedAt: new Date(),
      })
      .where(eq(runs.id, runId));
    const isTaskOurs = isCurrent && wasRunning && task.status === TaskStatus.Running;
    if (!isTaskOurs && finish.harnessSession === undefined) {
      return undefined;
    }
    const [updated] = await tx
      .update(tasks)
      .set({
        ...(isTaskOurs ? { status: ending.task } : {}),
        ...(isCurrent && finish.harnessSession !== undefined ? { harnessSession: finish.harnessSession } : {}),
        updatedAt: new Date(),
      })
      .where(eq(tasks.id, task.id))
      .returning();
    return updated;
  });
  if (done === false) {
    return false;
  }
  if (done !== undefined) {
    publishTask(runtime, done);
  }
  return true;
}

/**
 * Ends a worker's open runs that it can no longer finish: each running run fails, and its task goes back to the queue
 * once (a retry) or fails. A run a person stopped just ends; its task stays `cancelled`.
 *
 * @param runtime - The runtime.
 * @param workerId - The worker.
 * @param reason - Why, kept as each run's error.
 * @param [keep] - Runs the worker still holds, left open.
 * @returns How many runs it ended.
 */
export async function endWorkerRuns(
  runtime: TaskRuntime,
  workerId: string,
  reason: RunEnd,
  keep: readonly string[] = [],
): Promise<number> {
  const open = await runtime.db
    .select({ id: runs.id })
    .from(runs)
    .where(
      and(
        eq(runs.workerId, workerId),
        isNull(runs.endedAt),
        ...(keep.length === 0 ? [] : [notInArray(runs.id, [...keep])]),
      ),
    );
  for (const { id } of open) {
    await endRun(runtime, id, reason);
  }
  return open.length;
}

/**
 * Ends one open run its worker can't finish.
 *
 * @param runtime - The runtime.
 * @param runId - The run.
 * @param reason - Why.
 */
async function endRun(runtime: TaskRuntime, runId: string, reason: RunEnd): Promise<void> {
  const changed = await runtime.db.transaction(async (tx) => {
    const open = await lockOpenRun(tx, runId);
    if (open === undefined) {
      return undefined;
    }
    const { run, task } = open;
    const wasRunning = run.status === RunStatus.Running;
    await tx
      .update(runs)
      .set({ ...(wasRunning ? { status: RunStatus.Failed, error: reason } : {}), endedAt: new Date() })
      .where(eq(runs.id, runId));
    if (!wasRunning || task.status !== TaskStatus.Running) {
      return undefined;
    }
    const isRetried = task.retries === 0;
    const [updated] = await tx
      .update(tasks)
      .set(
        isRetried
          ? { status: TaskStatus.Queued, retries: task.retries + 1, updatedAt: new Date() }
          : { status: TaskStatus.Failed, updatedAt: new Date() },
      )
      .where(eq(tasks.id, task.id))
      .returning();
    return updated;
  });
  if (changed === undefined) {
    return;
  }
  publishTask(runtime, changed);
  if (changed.status === TaskStatus.Queued) {
    await wakeWorkers(runtime, changed.workspaceId);
  }
}

/**
 * At boot: the runs the last process left open. Each one's worker gets the grace a dropped channel gets, so a worker
 * that dials in again with its runs keeps them, and one that doesn't has them ended as if it went away. A run whose
 * worker was deleted ends at once.
 *
 * @param runtime - The runtime, before it listens.
 * @returns How many open runs there were.
 */
export async function recoverOpenRuns(runtime: TaskRuntime): Promise<number> {
  const open = await runtime.db.select({ id: runs.id, workerId: runs.workerId }).from(runs).where(isNull(runs.endedAt));
  for (const run of open) {
    if (run.workerId === null) {
      await endRun(runtime, run.id, RunEnd.WorkerGone);
    } else {
      runtime.workers.startGrace(run.workerId);
    }
  }
  return open.length;
}
