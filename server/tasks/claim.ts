import { and, count, eq, isNull, sql } from 'drizzle-orm';
import { type ClaimAnswer, type Harness, SESSION_HARNESSES } from '../../protocol/worker.ts';
import { runs } from '../db/tables/runs.ts';
import { tasks } from '../db/tables/tasks.ts';
import { workers } from '../db/tables/workers.ts';
import { RunStatus } from '../runs/vocabulary.ts';
import { lastSeq, readConversation } from './conversation.ts';
import { isKeptForAnother, mayTake, queuedTasks } from './placement.ts';
import { publishTask, type TaskRuntime } from './runtime.ts';
import { TaskStatus } from './vocabulary.ts';

/** `SESSION_HARNESSES` as the JSON array the claim's query tests a runner's harness against. */
const SESSIONS = JSON.stringify(SESSION_HARNESSES);

/** The task a claim picked, and what its assignment is built from. */
interface Candidate {
  taskId: string;
  slug: string;
  systemPrompt: string | null;
  harnessSession: string | null;
  harness: Harness;
  model: string;
}

/**
 * The oldest queued task the worker may take, locked, skipping any another claim holds.
 *
 * @remarks
 * The task's runner is its own, else the workspace's default, else the workspace's first. With no runner at all, nothing
 * can run it, and it stays queued.
 *
 * The worker may take the task when it may serve it (`mayTake`), and the task is not kept for another worker:
 *
 * - A task with a session on a harness that keeps it on its worker (`SESSION_HARNESSES`: `claude`, `opencode`) goes
 *   only to the worker that ran its latest run on that harness while that worker is online: the session is on that
 *   worker's disk (and a Claude Code may still be open there). Any other worker that takes it gets no session, so the
 *   conversation is replayed into a new one.
 * - A task queued again goes only to its preferred worker for the grace after it was queued (`isKeptForAnother`).
 *
 * @param workerId - The worker claiming.
 * @param online - The workers online now.
 * @param graceMs - How long a task queued again waits for its last worker.
 * @param now - The time now, in milliseconds.
 * @returns The query.
 */
const pickTask = (workerId: string, online: readonly string[], graceMs: number, now: number) => sql`
  select t.id as "taskId", s.slug, t.system_prompt as "systemPrompt", ru.harness, ru.model,
         case when ${SESSIONS}::jsonb @> jsonb_build_array(ru.harness) and held.worker_id is distinct from w.id then null
              else t.harness_session end as "harnessSession"
  ${queuedTasks(online)}
  join workers w on w.id = ${workerId}
  where t.status = ${TaskStatus.Queued}
    and ${mayTake('w')}
    and not (${SESSIONS}::jsonb @> jsonb_build_array(ru.harness) and t.harness_session is not null
             and held.worker_id <> w.id and ${JSON.stringify(online)}::jsonb @> jsonb_build_array(held.worker_id::text))
    and not ${isKeptForAnother(graceMs, now)}
  order by t.updated_at, t.id
  limit 1
  for update of t skip locked
`;

/**
 * Claims one queued task for a worker, atomically: two workers never take one task.
 *
 * @param runtime - The runtime.
 * @param workerId - The worker claiming.
 * @returns The assignment, or undefined when there is no task it may take, it is at its limit, or it is unknown.
 */
export async function claimTask(runtime: TaskRuntime, workerId: string): Promise<ClaimAnswer | undefined> {
  const claimed = await runtime.db.transaction(async (tx) => {
    // Locks the worker, so its own claims run one at a time and its limit holds.
    const [worker] = await tx.select().from(workers).where(eq(workers.id, workerId)).for('update');
    if (worker === undefined) {
      return undefined;
    }
    const [held] = await tx
      .select({ open: count() })
      .from(runs)
      .where(and(eq(runs.workerId, workerId), isNull(runs.endedAt)));
    if ((held?.open ?? 0) >= worker.maxConcurrentRuns) {
      return undefined;
    }
    const [candidate] = await tx.execute<Candidate & Record<string, unknown>>(
      pickTask(workerId, runtime.workers.online(), runtime.taskSettings.lastWorkerGraceMs, Date.now()),
      'objects',
    );
    if (candidate === undefined) {
      return undefined;
    }
    const [run] = await tx
      .insert(runs)
      .values({
        taskId: candidate.taskId,
        workerId,
        workerName: worker.name,
        harness: candidate.harness,
        model: candidate.model,
        status: RunStatus.Running,
        handedSeq: await lastSeq(tx, candidate.taskId),
      })
      .returning();
    const [task] = await tx
      .update(tasks)
      .set({ status: TaskStatus.Running, updatedAt: new Date() })
      .where(eq(tasks.id, candidate.taskId))
      .returning();
    if (run === undefined || task === undefined) {
      throw new Error(`Claiming task ${candidate.taskId} wrote nothing.`);
    }
    const messages = await readConversation(tx, candidate.taskId);
    return { run, task, candidate, messages };
  });
  if (claimed === undefined) {
    return undefined;
  }
  const { run, task, candidate, messages } = claimed;
  publishTask(runtime, task);
  return {
    runId: run.id,
    taskId: task.id,
    workspace: candidate.slug,
    harness: candidate.harness,
    model: candidate.model,
    systemPrompt: candidate.systemPrompt,
    messages,
    // Under the workspace, so the run's model calls are counted to it. Paths: the worker puts them under the address
    // it reaches the app at.
    modelsPath: `/v1/w/${encodeURIComponent(candidate.slug)}`,
    mcpPath: `/mcp/w/${encodeURIComponent(candidate.slug)}`,
    harnessSession: candidate.harnessSession,
  };
}
