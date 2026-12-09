import { and, eq, inArray, sql } from 'drizzle-orm';
import { ChannelMessageType } from '../../protocol/worker.ts';
import { workers } from '../db/tables/workers.ts';
import { workspaceWorkers } from '../db/tables/workspace-workers.ts';
import { workspaces } from '../db/tables/workspaces.ts';
import type { TaskRuntime } from './runtime.ts';

/**
 * Wakes every online worker that may serve a workspace, so one claims the task just queued there at once.
 *
 * @param runtime - The runtime.
 * @param workspaceId - The workspace a task was queued in.
 * @param [first] - The worker to wake before the others: the one holding the task's session (`claude`, `opencode`).
 * @returns The workers woken, in the order they were.
 *
 * @remarks
 * It checks the workspace only: the worker's `workspaces` and the workspace's listed workers. Whether the worker offers the
 * runner's harness and model is the claim's to decide; a worker that can't take the task gets 204.
 */
export async function wakeWorkers(
  runtime: TaskRuntime,
  workspaceId: string,
  first: string | null = null,
): Promise<string[]> {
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
  const serving = await runtime.db
    .select({ id: workers.id })
    .from(workers)
    .where(
      and(
        inArray(workers.id, online),
        sql`(${workers.workspaces} is null or ${workers.workspaces} @> jsonb_build_array(${workspace.slug}::text))`,
      ),
    );
  const woken = serving
    .map((worker) => worker.id)
    .toSorted((a, b) => Number(b === first) - Number(a === first))
    .filter((id) => listedIds.size === 0 || listedIds.has(id))
    .filter((id) => runtime.workers.send(id, { type: ChannelMessageType.Wake }));
  return woken;
}
