import type { WorkerSettings } from '../core/defaults.ts';
import type { Snapshot, SnapshotWorker } from '../db/snapshot.ts';
import { LOCAL_WORKER_NAME } from '../db/tables/workers.ts';
import type { WorkerRegistry } from './registry.ts';

/**
 * Finds a worker as runs name it.
 *
 * @param snapshot - The snapshot.
 * @param workerId - The worker, or null for `local`.
 * @returns The worker, or undefined for one that is gone.
 */
export function workerOf(snapshot: Snapshot, workerId: string | null): SnapshotWorker | undefined {
  return workerId === null
    ? [...snapshot.workers.values()].find((worker) => worker.name === LOCAL_WORKER_NAME)
    : snapshot.workers.get(workerId);
}

/**
 * Says how many runs a worker may run at once.
 *
 * @param worker - The worker.
 * @param registry - What each remote worker said in its hello.
 * @param settings - The limit of a remote worker nobody set one for.
 * @returns The limit, or null for none: `local`, with none set.
 *
 * @remarks
 * A person sets the limit, and a remote worker's own machine may hold it lower, never higher.
 */
export function concurrentRunLimit(
  worker: SnapshotWorker,
  registry: WorkerRegistry,
  settings: Pick<WorkerSettings, 'maxConcurrentRuns'>,
): number | null {
  if (worker.name === LOCAL_WORKER_NAME) {
    return worker.maxConcurrentRuns;
  }
  const set = worker.maxConcurrentRuns ?? settings.maxConcurrentRuns;
  const ownLimit = registry.ownRunLimit(worker.id);
  return ownLimit === null ? set : Math.min(set, ownLimit);
}
