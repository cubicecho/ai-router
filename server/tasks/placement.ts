import { type SQL, sql } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { TaskStatus } from './vocabulary.ts';

// Which worker a queued task goes to first. A task queued again prefers the worker that ran its latest run on the
// harness its runner has now (its "last worker"): for a grace after it was queued, only that worker may claim it,
// while it is online, may take the task and is under its limit. The claim's filter and the wake read the same rows,
// so a worker is woken alone exactly while the claim keeps the task for it.

/**
 * Whether a worker may take task `t` in workspace `s` on runner `ru`: it serves the workspace (its `workspaces` is null
 * or names it, and the workspace lists no workers or lists it), it offers the runner's harness with the runner's model
 * (an empty model list is any model), and the runner's worker and machine, when set, are it and its machine.
 *
 * @param alias - The worker's alias in the query.
 * @returns The condition.
 */
export function mayTake(alias: string): SQL {
  const w = sql.raw(alias);
  return sql`
    (${w}.workspaces is null or ${w}.workspaces @> jsonb_build_array(s.slug))
    and (not exists (select 1 from workspace_workers sw where sw.workspace_id = s.id)
         or exists (select 1 from workspace_workers sw where sw.workspace_id = s.id and sw.worker_id = ${w}.id))
    and exists (
      select 1 from jsonb_array_elements(${w}.harnesses) h
      where h->>'name' = ru.harness
        and (jsonb_array_length(coalesce(h->'models', '[]'::jsonb)) = 0 or h->'models' @> jsonb_build_array(ru.model))
    )
    and (ru.worker_id is null or ru.worker_id = ${w}.id)
    and (ru.machine_id is null or ru.machine_id = ${w}.machine_id)`;
}

/**
 * The queued tasks with their workspace `s`, their runner `ru`, `held` (the worker of their latest run on the runner's
 * harness: the one holding a session, and the last worker), and `preferred` (that worker, while it is online, may take
 * the task and is under its limit; else no row).
 *
 * @param online - The workers online now.
 * @returns The `from` clause, aliasing the task `t`.
 */
export function queuedTasks(online: readonly string[]): SQL {
  return sql`
  from tasks t
  join workspaces s on s.id = t.workspace_id
  join workspace_runners ru on ru.id = t.runner_id
  left join lateral (
    select r.worker_id from runs r
    where r.task_id = t.id and r.harness = ru.harness
    order by r.started_at desc, r.id desc
    limit 1
  ) held on true
  left join lateral (
    select lw.id from workers lw
    where lw.id = held.worker_id
      and ${JSON.stringify(online)}::jsonb @> jsonb_build_array(lw.id::text)
      and ${mayTake('lw')}
      and (select count(*) from runs o where o.worker_id = lw.id and o.ended_at is null) < lw.max_concurrent_runs
  ) preferred on true`;
}

/**
 * Whether task `t` is kept for its preferred worker, and that worker is not `w`: it was queued less than the grace ago,
 * as its `updated_at` tells, which queuing it sets.
 *
 * @param graceMs - How long the task waits for its last worker.
 * @param now - The time now, in milliseconds.
 * @returns The condition.
 */
export function isKeptForAnother(graceMs: number, now: number): SQL {
  const since = new Date(now - graceMs).toISOString();
  return sql`(preferred.id is not null and preferred.id <> w.id and t.updated_at > ${since}::timestamptz)`;
}

/**
 * Finds the worker a queued task should be woken on alone: its last worker, while that worker is online, may take it
 * and is under its limit.
 *
 * @param db - The database.
 * @param taskId - The task.
 * @param online - The workers online now.
 * @returns The worker's id, or undefined when the task has none, or is not queued.
 */
export async function preferredWorkerOf(
  db: DB,
  taskId: string,
  online: readonly string[],
): Promise<string | undefined> {
  const [row] = await db.execute<{ workerId: string | null }>(
    sql`select preferred.id as "workerId" ${queuedTasks(online)}
        where t.id = ${taskId} and t.status = ${TaskStatus.Queued}`,
    'objects',
  );
  return row?.workerId ?? undefined;
}
