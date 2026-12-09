import { and, count, eq, isNull, sql } from 'drizzle-orm';
import { type Assignment, Harness } from '../../protocol/worker.ts';
import { runs } from '../db/tables/runs.ts';
import { tasks } from '../db/tables/tasks.ts';
import { workers } from '../db/tables/workers.ts';
import { RunStatus } from '../runs/vocabulary.ts';
import { lastSeq, readConversation } from './conversation.ts';
import { publishTask, type TaskRuntime } from './runtime.ts';
import { TaskStatus } from './vocabulary.ts';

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
 * The task's runner is its own, else the space's default, else the space's first. A space with no runners at all
 * runs its tasks on `agent-core` with the space's first model (`<provider>/<model>`); with no model either, nothing
 * can run them, and they stay queued.
 *
 * The worker may take the task when it serves the space (its `spaces` is null or names it, and the space lists no
 * workers or lists it), it offers the runner's harness with the runner's model (an empty model list is any model),
 * and the runner's worker and machine, when set, are it and its machine.
 *
 * A `claude` task with a session goes only to the worker that ran its latest `claude` run while that worker is
 * online: its Claude Code may still be open there, and its `~/.claude` holds the session. Any other worker that takes
 * it gets no session, so the conversation is replayed into a new one.
 *
 * @param workerId - The worker claiming.
 * @param online - The workers online now.
 * @returns The query.
 */
const pickTask = (workerId: string, online: readonly string[]) => sql`
  select t.id as "taskId", s.slug, s.system_prompt as "systemPrompt", ru.harness, ru.model,
         case when ru.harness = ${Harness.Claude} and held.worker_id is distinct from w.id then null
              else t.harness_session end as "harnessSession"
  from tasks t
  join spaces s on s.id = t.space_id
  join workers w on w.id = ${workerId}
  left join lateral (
    select r.worker_id from runs r
    where r.task_id = t.id and r.harness = ${Harness.Claude}
    order by r.started_at desc, r.id desc
    limit 1
  ) held on true
  cross join lateral (
    select c.harness, c.model, c.worker_id, c.machine_id from (
      select r.harness, r.model, r.worker_id, r.machine_id, 0 as rank
        from space_runners r where r.id = t.runner_id
      union all
      select r.harness, r.model, r.worker_id, r.machine_id, 1
        from space_runners r where t.runner_id is null and r.space_id = t.space_id and r.is_default
      union all
      (select r.harness, r.model, r.worker_id, r.machine_id, 2
        from space_runners r where t.runner_id is null and r.space_id = t.space_id
        order by r.created_at, r.id limit 1)
      union all
      (select 'agent-core', p.name || '/' || m.model, null::uuid, null::uuid, 3
        from space_models m join providers p on p.id = m.provider_id
        where t.runner_id is null and m.space_id = t.space_id
          and not exists (select 1 from space_runners r where r.space_id = t.space_id)
        order by m.id limit 1)
    ) c order by c.rank limit 1
  ) ru
  where t.status = ${TaskStatus.Queued}
    and (w.spaces is null or w.spaces @> jsonb_build_array(s.slug))
    and (not exists (select 1 from space_workers sw where sw.space_id = s.id)
         or exists (select 1 from space_workers sw where sw.space_id = s.id and sw.worker_id = w.id))
    and exists (
      select 1 from jsonb_array_elements(w.harnesses) h
      where h->>'name' = ru.harness
        and (jsonb_array_length(coalesce(h->'models', '[]'::jsonb)) = 0 or h->'models' @> jsonb_build_array(ru.model))
    )
    and (ru.worker_id is null or ru.worker_id = w.id)
    and (ru.machine_id is null or ru.machine_id = w.machine_id)
    and not (ru.harness = ${Harness.Claude} and t.harness_session is not null and held.worker_id <> w.id
             and ${JSON.stringify(online)}::jsonb @> jsonb_build_array(held.worker_id::text))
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
export async function claimTask(runtime: TaskRuntime, workerId: string): Promise<Assignment | undefined> {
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
      pickTask(workerId, runtime.workers.online()),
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
  const spaceUrl = `${runtime.publicUrl}/s/${encodeURIComponent(candidate.slug)}`;
  return {
    runId: run.id,
    taskId: task.id,
    space: candidate.slug,
    harness: candidate.harness,
    model: candidate.model,
    systemPrompt: candidate.systemPrompt,
    messages,
    modelsUrl: `${spaceUrl}/v1`,
    mcpUrl: `${spaceUrl}/mcp`,
    harnessSession: candidate.harnessSession,
  };
}
