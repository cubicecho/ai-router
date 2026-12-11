import { eq } from 'drizzle-orm';
import { ChannelMessageType, RunError, RunOutcome } from '../../protocol/worker.ts';
import { MS_PER_DAY } from '../../server/consts.ts';
import { runEvents } from '../../server/db/tables/run-events.ts';
import { runs } from '../../server/db/tables/runs.ts';
import { taskMessages } from '../../server/db/tables/task-messages.ts';
import { tasks } from '../../server/db/tables/tasks.ts';
import { RUN_DEFAULTS } from '../../server/defaults.ts';
import { pastTimeLimit, pruneRunEvents, startRunUpkeep, stopRunsPastTimeLimit } from '../../server/runs/upkeep.ts';
import { RunStatus } from '../../server/runs/vocabulary.ts';
import { startTask } from '../../server/tasks/service.ts';
import { TaskStatus } from '../../server/tasks/vocabulary.ts';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import { type FakeWorker, helloWorker, seedWorkspace, startTestApp, type TestApp } from '../tasks/fixtures.ts';

let db: TestDb;
let app: TestApp;

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await closeTestDb(db);
});
beforeEach(async () => {
  await resetTestDb(db);
  app = await startTestApp(db, { worker: { reconnectGraceMs: 100, heartbeatMs: 50 } });
});
afterEach(async () => {
  await app.close();
});

/**
 * Starts a task and has a connected worker claim it.
 *
 * @returns The worker, the runner, the task and its run.
 */
async function claimedRun(): Promise<{ worker: FakeWorker; runnerId: string; taskId: string; runId: string }> {
  const { runnerId } = await seedWorkspace(db, 'work');
  const worker = await helloWorker(app);
  await worker.connect();
  const task = await startTask(app.tasks, { workspace: 'work', message: 'Work a long time.', runnerId });
  const run = await worker.claim();
  if (run === undefined) {
    throw new Error('no assignment');
  }
  return { worker, runnerId, taskId: task.id, runId: run.runId };
}

/**
 * Reads a run's row.
 *
 * @param runId - The run.
 * @returns It.
 */
async function runRow(runId: string) {
  const [row] = await db.select().from(runs).where(eq(runs.id, runId));
  return row;
}

/**
 * Reads a task's status.
 *
 * @param taskId - The task.
 * @returns Its status.
 */
async function taskStatus(taskId: string) {
  const [row] = await db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, taskId));
  return row?.status;
}

describe('the running time limit', () => {
  it('leaves a run inside the limit running', async () => {
    const { runId } = await claimedRun();
    const justInside = new Date(Date.now() + RUN_DEFAULTS.maxRunningMs - 60_000);
    expect(await stopRunsPastTimeLimit(app.tasks, justInside)).toBe(0);
    expect((await runRow(runId))?.status).toBe(RunStatus.Running);
  });

  it('fails a run past the limit and its task, and sends its worker cancel', async () => {
    const { worker, taskId, runId } = await claimedRun();
    const past = new Date(Date.now() + RUN_DEFAULTS.maxRunningMs + 1000);
    expect(await stopRunsPastTimeLimit(app.tasks, past)).toBe(1);
    expect(await runRow(runId)).toMatchObject({
      status: RunStatus.Failed,
      error: pastTimeLimit(RUN_DEFAULTS.maxRunningMs),
      endedAt: null,
    });
    expect(pastTimeLimit(RUN_DEFAULTS.maxRunningMs)).toBe('it ran past the time limit of 120 minutes');
    expect(await taskStatus(taskId)).toBe(TaskStatus.Failed);
    await vi.waitFor(() =>
      expect(worker.messages).toContainEqual({ type: ChannelMessageType.Cancel, runId: expect.any(String) }),
    );

    // The worker's finish for the cancel ends the run and leaves both as the limit left them.
    expect(
      await worker.finish(runId, {
        outcome: RunOutcome.Failed,
        error: RunError.Cancelled,
        messages: [{ role: 'assistant', content: 'Partway.' }],
      }),
    ).toBe(204);
    const ended = await runRow(runId);
    expect(ended).toMatchObject({ status: RunStatus.Failed, error: pastTimeLimit(RUN_DEFAULTS.maxRunningMs) });
    expect(ended?.endedAt).not.toBeNull();
    expect(await taskStatus(taskId)).toBe(TaskStatus.Failed);
    // Not stopped twice.
    expect(await stopRunsPastTimeLimit(app.tasks, past)).toBe(0);
  });

  it('leaves a run a person already stopped alone', async () => {
    const { runId } = await claimedRun();
    await db.update(runs).set({ status: RunStatus.Cancelled }).where(eq(runs.id, runId));
    const past = new Date(Date.now() + RUN_DEFAULTS.maxRunningMs + 1000);
    expect(await stopRunsPastTimeLimit(app.tasks, past)).toBe(0);
    expect((await runRow(runId))?.status).toBe(RunStatus.Cancelled);
  });
});

describe('pruning run events', () => {
  /**
   * Gives a run three events and ends it at a time.
   *
   * @param worker - Its worker.
   * @param runId - The run.
   * @param endedAt - When it ended.
   */
  async function endWithEvents(worker: FakeWorker, runId: string, endedAt: Date): Promise<void> {
    const events = [
      { kind: 'output', text: 'a' },
      { kind: 'output', text: 'b' },
      { kind: 'output', text: 'c' },
    ] as never;
    expect(await worker.events(runId, { events })).toBe(204);
    await worker.finish(runId, { outcome: RunOutcome.Idle, messages: [{ role: 'assistant', content: 'Done.' }] });
    await db.update(runs).set({ endedAt }).where(eq(runs.id, runId));
  }

  it('deletes, in batches, only the events of runs that ended before the keep, and keeps the rest', async () => {
    const { worker, runnerId, taskId, runId } = await claimedRun();
    const now = new Date();
    const keepMs = RUN_DEFAULTS.keepEventsDays * MS_PER_DAY;
    await endWithEvents(worker, runId, new Date(now.getTime() - keepMs - 1000));

    await startTask(app.tasks, { workspace: 'work', message: 'Again.', runnerId });
    const recent = await worker.claim();
    if (recent === undefined) {
      throw new Error('no assignment');
    }
    await endWithEvents(worker, recent.runId, new Date(now.getTime() - keepMs + 60_000));

    expect(await pruneRunEvents(db, now, { pruneBatchSize: 2 })).toBe(3);
    expect(await db.select().from(runEvents).where(eq(runEvents.runId, runId))).toEqual([]);
    expect(await db.select().from(runEvents).where(eq(runEvents.runId, recent.runId))).toHaveLength(3);
    // The run, its task and its messages are kept.
    expect(await runRow(runId)).toBeDefined();
    expect(await taskStatus(taskId)).toBe(TaskStatus.Idle);
    expect(await db.select().from(taskMessages).where(eq(taskMessages.taskId, taskId))).toHaveLength(2);
    expect(await pruneRunEvents(db, now)).toBe(0);
  });

  it('leaves an open run alone, however old', async () => {
    const { worker, runId } = await claimedRun();
    expect(await worker.events(runId, { events: [{ kind: 'output', text: 'a' }] as never })).toBe(204);
    const farLater = new Date(Date.now() + 10 * RUN_DEFAULTS.keepEventsDays * MS_PER_DAY);
    expect(await pruneRunEvents(db, farLater)).toBe(0);
  });
});

describe('the upkeep timers', () => {
  it('sweeps once at start and on each interval, and stops', async () => {
    const { runId } = await claimedRun();
    const timers: { ms: number; sweep: () => void; isStopped: boolean }[] = [];
    let now = new Date();
    const upkeep = startRunUpkeep(app.tasks, {
      settings: { maxRunningMs: 60_000, timeLimitCheckMs: 1000, pruneEveryMs: 5000 },
      now: () => now,
      every: (ms, sweep) => {
        const timer = { ms, sweep, isStopped: false };
        timers.push(timer);
        return () => {
          timer.isStopped = true;
        };
      },
    });
    expect(timers.map((timer) => timer.ms)).toEqual([1000, 5000]);
    // The first sweep, at start, finds the run inside the limit.
    expect((await runRow(runId))?.status).toBe(RunStatus.Running);

    now = new Date(now.getTime() + 61_000);
    timers[0]?.sweep();
    await vi.waitFor(async () => expect((await runRow(runId))?.status).toBe(RunStatus.Failed));
    expect((await runRow(runId))?.error).toBe(pastTimeLimit(60_000));

    upkeep.stop();
    expect(timers.every((timer) => timer.isStopped)).toBe(true);
  });
});
