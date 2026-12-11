import { and, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import { ChannelMessageType } from '../../protocol/worker.ts';
import { runs } from '../db/tables/runs.ts';
import type { Task } from '../db/tables/tasks.ts';
import { workers } from '../db/tables/workers.ts';
import { workspaceWorkers } from '../db/tables/workspace-workers.ts';
import { workspaces } from '../db/tables/workspaces.ts';
import { preferredWorkerOf } from './placement.ts';
import type { TaskRuntime } from './runtime.ts';

/**
 * Wakes every online worker that may serve a workspace, the least busy first, so one claims what was queued there at
 * once.
 *
 * @param runtime - The runtime.
 * @param workspaceId - The workspace.
 * @returns The workers woken, in the order they were.
 *
 * @remarks
 * It checks the workspace only: the worker's `workspaces` and the workspace's listed workers. Whether the worker offers the
 * runner's harness and model is the claim's to decide; a worker that can't take a task gets 204. The least busy is the
 * one with the fewest open runs.
 */
export async function wakeWorkers(runtime: TaskRuntime, workspaceId: string): Promise<string[]> {
  const online = runtime.workers.online();
  if (online.length === 0) {
    return [];
  }
  const [workspace] = await runtime.db
    .select({ slug: workspaces.slug })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  if (workspace === undefined) {
    return [];
  }
  const listed = await runtime.db
    .select({ workerId: workspaceWorkers.workerId })
    .from(workspaceWorkers)
    .where(eq(workspaceWorkers.workspaceId, workspaceId));
  const listedIds = new Set(listed.map((row) => row.workerId));
  const open = count(runs.id);
  const serving = await runtime.db
    .select({ id: workers.id })
    .from(workers)
    .leftJoin(runs, and(eq(runs.workerId, workers.id), isNull(runs.endedAt)))
    .where(
      and(
        inArray(workers.id, online),
        sql`(${workers.workspaces} is null or ${workers.workspaces} @> jsonb_build_array(${workspace.slug}::text))`,
      ),
    )
    .groupBy(workers.id)
    .orderBy(open, workers.id);
  const woken = serving
    .map((worker) => worker.id)
    .filter((id) => listedIds.size === 0 || listedIds.has(id))
    .filter((id) => runtime.workers.send(id, { type: ChannelMessageType.Wake }));
  return woken;
}

/**
 * Wakes the workers for a task just queued. When it has a preferred worker (the one that ran its latest run, while it is
 * online, may take the task and is under its limit), that worker is woken alone, and the others once the claim stops
 * keeping the task for it; otherwise every worker of its workspace is woken at once, the least busy first.
 *
 * @param runtime - The runtime.
 * @param task - The task.
 * @returns The workers woken now, in the order they were.
 */
export async function wakeForTask(runtime: TaskRuntime, task: Pick<Task, 'id' | 'workspaceId'>): Promise<string[]> {
  const preferred = await preferredWorkerOf(runtime.db, task.id, runtime.workers.online());
  const isWokenAlone = preferred !== undefined && runtime.workers.send(preferred, { type: ChannelMessageType.Wake });
  if (!isWokenAlone) {
    return wakeWorkers(runtime, task.workspaceId);
  }
  const timer = setTimeout(() => {
    // A wake that fails costs nothing: a worker claims again when it dials in or a run of its ends.
    wakeWorkers(runtime, task.workspaceId).catch(() => undefined);
  }, runtime.taskSettings.lastWorkerGraceMs);
  // The wait never holds the process open on its own.
  timer.unref();
  return [preferred];
}
