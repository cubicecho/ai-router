import { eq } from 'drizzle-orm';
import type { Hello } from '../../protocol/worker.ts';
import { machines } from '../db/tables/machines.ts';
import { workers } from '../db/tables/workers.ts';
import { endWorkerRuns, RunEnd } from '../runs/report.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
import { isUuid } from './uuid.ts';

/**
 * Takes a worker's hello: its machine and its row are made or updated by name, so the same worker name always gets
 * the same id, and any run the app gave it that it no longer holds ends as its worker going away would end it.
 *
 * @param runtime - The runtime.
 * @param hello - What the worker said.
 * @returns Its id.
 */
export async function takeHello(runtime: TaskRuntime, hello: Hello): Promise<string> {
  const now = new Date();
  const workerId = await runtime.db.transaction(async (tx) => {
    const [machine] = await tx
      .insert(machines)
      .values({ name: hello.machine })
      .onConflictDoUpdate({ target: machines.name, set: { updatedAt: now } })
      .returning({ id: machines.id });
    if (machine === undefined) {
      throw new Error(`Saying hello wrote no machine for ${hello.machine}.`);
    }
    const fields = {
      machineId: machine.id,
      version: hello.version,
      harnesses: hello.harnesses,
      workspaces: hello.workspaces,
      localServers: hello.localServers,
      maxConcurrentRuns: hello.maxConcurrentRuns,
      lastSeenAt: now,
    };
    const [worker] = await tx
      .insert(workers)
      .values({ name: hello.name, ...fields })
      .onConflictDoUpdate({ target: workers.name, set: { ...fields, updatedAt: now } })
      .returning({ id: workers.id });
    if (worker === undefined) {
      throw new Error(`Saying hello wrote no worker for ${hello.name}.`);
    }
    return worker.id;
  });
  await endWorkerRuns(runtime, workerId, RunEnd.WorkerLostIt, hello.runs.filter(isUuid));
  return workerId;
}

/**
 * Records that a worker's channel answered now.
 *
 * @param runtime - The runtime.
 * @param workerId - The worker.
 */
export async function markSeen(runtime: TaskRuntime, workerId: string): Promise<void> {
  await runtime.db.update(workers).set({ lastSeenAt: new Date() }).where(eq(workers.id, workerId));
}
