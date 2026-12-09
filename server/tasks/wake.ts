import { and, eq, inArray, sql } from 'drizzle-orm';
import { ChannelMessageType } from '../../protocol/worker.ts';
import { spaceWorkers } from '../db/tables/space-workers.ts';
import { spaces } from '../db/tables/spaces.ts';
import { workers } from '../db/tables/workers.ts';
import type { TaskRuntime } from './runtime.ts';

/**
 * Wakes every online worker that may serve a space, so one claims the task just queued there at once.
 *
 * @param runtime - The runtime.
 * @param spaceId - The space a task was queued in.
 * @param [first] - The worker to wake before the others: the one holding the task's Claude Code session.
 * @returns The workers woken, in the order they were.
 *
 * @remarks
 * It checks the space only: the worker's `spaces` and the space's listed workers. Whether the worker offers the
 * runner's harness and model is the claim's to decide; a worker that can't take the task gets 204.
 */
export async function wakeWorkers(
  runtime: TaskRuntime,
  spaceId: string,
  first: string | null = null,
): Promise<string[]> {
  const online = runtime.workers.online();
  if (online.length === 0) {
    return [];
  }
  const [space] = await runtime.db.select({ slug: spaces.slug }).from(spaces).where(eq(spaces.id, spaceId));
  if (space === undefined) {
    return [];
  }
  const listed = await runtime.db
    .select({ workerId: spaceWorkers.workerId })
    .from(spaceWorkers)
    .where(eq(spaceWorkers.spaceId, spaceId));
  const listedIds = new Set(listed.map((row) => row.workerId));
  const serving = await runtime.db
    .select({ id: workers.id })
    .from(workers)
    .where(
      and(
        inArray(workers.id, online),
        sql`(${workers.spaces} is null or ${workers.spaces} @> jsonb_build_array(${space.slug}::text))`,
      ),
    );
  const woken = serving
    .map((worker) => worker.id)
    .toSorted((a, b) => Number(b === first) - Number(a === first))
    .filter((id) => listedIds.size === 0 || listedIds.has(id))
    .filter((id) => runtime.workers.send(id, { type: ChannelMessageType.Wake }));
  return woken;
}
