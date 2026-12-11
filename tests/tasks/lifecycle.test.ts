import { asc, eq, sql } from 'drizzle-orm';
import { ChannelMessageType, Harness, RunError, RunOutcome, WORKER_DOORS } from '../../protocol/worker.ts';
import { machines } from '../../server/db/tables/machines.ts';
import { runEvents } from '../../server/db/tables/run-events.ts';
import { runs } from '../../server/db/tables/runs.ts';
import { taskMessages } from '../../server/db/tables/task-messages.ts';
import { tasks } from '../../server/db/tables/tasks.ts';
import { workers } from '../../server/db/tables/workers.ts';
import { workspaceRunners } from '../../server/db/tables/workspace-runners.ts';
import { workspaceWorkers } from '../../server/db/tables/workspace-workers.ts';
import { recoverOpenRuns } from '../../server/runs/report.ts';
import { RunStatus } from '../../server/runs/vocabulary.ts';
import { createTaskRuntime } from '../../server/tasks/runtime.ts';
import { closeTask, retryTask, sendToTask, startTask, stopTask } from '../../server/tasks/service.ts';
import { TaskStatus } from '../../server/tasks/vocabulary.ts';
import { wakeWorkers } from '../../server/tasks/wake.ts';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import {
  type FakeWorker,
  helloOf,
  helloWorker,
  post,
  seedRunner,
  seedWorkspace,
  startTestApp,
  type TestApp,
} from './fixtures.ts';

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
 * Reads a task's row.
 *
 * @param taskId - The task.
 * @returns It.
 */
async function taskRow(taskId: string) {
  const [row] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  return row;
}

describe('a task, start to finish', () => {
  it('finishes idle when its run started at a time with microseconds, as Postgres keeps it', async () => {
    // PGlite stamps whole milliseconds; Postgres doesn't, and a JS Date drops the rest.
    const { runnerId } = await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    await worker.connect();
    const task = await startTask(app.tasks, { workspace: 'work', message: 'Tell me a joke.', runnerId });
    const run = await worker.claim();
    if (run === undefined) {
      throw new Error('no assignment');
    }
    await db.execute(
      sql`update runs set started_at = started_at + interval '737 microseconds' where id = ${run.runId}`,
    );
    expect(
      await worker.finish(run.runId, {
        outcome: RunOutcome.Idle,
        messages: [{ role: 'assistant', content: 'Atoms.' }],
      }),
    ).toBe(204);
    expect((await taskRow(task.id))?.status).toBe(TaskStatus.Idle);
    const stored = await db.select().from(taskMessages).where(eq(taskMessages.taskId, task.id));
    expect(stored.map((message) => message.role)).toEqual(['user', 'assistant']);
  });

  it('is claimed, reports events, finishes idle, and a reply queues a run with the whole conversation', async () => {
    const { runnerId } = await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    await worker.connect();
    const task = await startTask(app.tasks, { workspace: 'work', message: 'Say hello.\nAnd more.', runnerId });
    expect(task).toMatchObject({ status: TaskStatus.Queued, title: 'Say hello.' });
    // Nothing sets a task's prompt yet but its caller's system messages, which /agents will hand over.
    await db.update(tasks).set({ systemPrompt: 'Be brief.' }).where(eq(tasks.id, task.id));
    await vi.waitFor(() => expect(worker.messages).toContainEqual({ type: ChannelMessageType.Wake }));

    const first = await worker.claim();
    expect(first).toMatchObject({
      taskId: task.id,
      workspace: 'work',
      harness: Harness.AgentCore,
      model: 'prov-work/model-1',
      systemPrompt: 'Be brief.',
      messages: [{ role: 'user', content: 'Say hello.\nAnd more.' }],
      modelsUrl: `${app.base}/v1`,
      mcpUrl: `${app.base}/mcp/w/work`,
      harnessSession: null,
    });
    if (first === undefined) {
      throw new Error('no assignment');
    }
    expect((await taskRow(task.id))?.status).toBe(TaskStatus.Running);
    // At its limit of one run, it gets nothing more.
    expect(await worker.claim()).toBeUndefined();

    expect(
      await worker.events(first.runId, {
        events: [
          { kind: 'output', text: 'Hel' },
          { kind: 'output', text: 'lo' },
        ] as never,
      }),
    ).toBe(204);
    expect(await worker.events(first.runId, { events: [{ kind: 'output', text: '!' }] as never })).toBe(204);
    const stored = await db
      .select()
      .from(runEvents)
      .where(eq(runEvents.runId, first.runId))
      .orderBy(asc(runEvents.seq));
    expect(stored.map((event) => [event.seq, event.kind])).toEqual([
      [1, 'output'],
      [2, 'output'],
      [3, 'output'],
    ]);

    expect(
      await worker.finish(first.runId, {
        outcome: RunOutcome.Idle,
        messages: [{ role: 'assistant', content: 'Hello!' }],
        usage: { promptTokens: 3, completionTokens: 1, totalTokens: 4 },
        harnessSession: 'session-1',
      }),
    ).toBe(204);
    expect(await taskRow(task.id)).toMatchObject({ status: TaskStatus.Idle, harnessSession: 'session-1' });
    const [run] = await db.select().from(runs).where(eq(runs.id, first.runId));
    expect(run).toMatchObject({ status: RunStatus.Completed, usage: { totalTokens: 4 } });
    expect(run?.endedAt).not.toBeNull();
    // A finished run takes nothing more.
    expect(await worker.events(first.runId, { events: [{ kind: 'output', text: '?' }] as never })).toBe(404);
    expect(await worker.finish(first.runId, { outcome: RunOutcome.Idle, messages: [] })).toBe(404);

    const replied = await sendToTask(app.tasks, task.id, 'Now in French.');
    expect(replied.status).toBe(TaskStatus.Queued);
    const second = await worker.claim();
    expect(second?.messages).toEqual([
      { role: 'user', content: 'Say hello.\nAnd more.' },
      { role: 'assistant', content: 'Hello!' },
      { role: 'user', content: 'Now in French.' },
    ]);
    expect(second?.harnessSession).toBe('session-1');
    const seqs = await db
      .select({ seq: taskMessages.seq })
      .from(taskMessages)
      .where(eq(taskMessages.taskId, task.id))
      .orderBy(asc(taskMessages.seq));
    expect(seqs.map((row) => row.seq)).toEqual([1, 2, 3]);
  });

  it('gives each of two racing workers a different task, and the third claim nothing', async () => {
    const { runnerId } = await seedWorkspace(db, 'work');
    const a = await helloWorker(app, { name: 'a' });
    const b = await helloWorker(app, { name: 'b' });
    const c = await helloWorker(app, { name: 'c' });
    await startTask(app.tasks, { workspace: 'work', message: 'one', runnerId });
    await startTask(app.tasks, { workspace: 'work', message: 'two', runnerId });
    const claims = await Promise.all([a.claim(), b.claim(), c.claim()]);
    const taken = claims.filter((claim) => claim !== undefined);
    expect(taken).toHaveLength(2);
    expect(new Set(taken.map((claim) => claim?.taskId)).size).toBe(2);
  });

  it('keeps the same worker id for the same name, and one machine per name', async () => {
    const first = await helloWorker(app, { name: 'same', machine: 'box' });
    const again = await helloWorker(app, { name: 'same', machine: 'box', maxConcurrentRuns: 3 });
    await helloWorker(app, { name: 'other', machine: 'box' });
    expect(again.workerId).toBe(first.workerId);
    expect(await db.select().from(machines)).toHaveLength(1);
    const [row] = await db.select().from(workers).where(eq(workers.id, first.workerId));
    expect(row?.maxConcurrentRuns).toBe(3);
  });

  it("keeps the names of the worker's own servers, and none for a worker that says nothing of them", async () => {
    const { workerId } = await helloWorker(app, { name: 'local', localServers: ['git', 'files'] });
    const [row] = await db.select().from(workers).where(eq(workers.id, workerId));
    expect(row?.localServers).toEqual(['git', 'files']);
    const { localServers: _said, ...older } = helloOf({ name: 'older' });
    const answer = await post(`${app.base}${WORKER_DOORS.hello()}`, older);
    const { workerId: olderId } = (await answer.json()) as { workerId: string };
    const [olderRow] = await db.select().from(workers).where(eq(workers.id, olderId));
    expect(olderRow?.localServers).toEqual([]);
  });
});

describe('which worker may claim a task', () => {
  it("follows the worker's workspaces and the workspace's listed workers", async () => {
    const { workspaceId, runnerId } = await seedWorkspace(db, 'work');
    const elsewhere = await helloWorker(app, { name: 'elsewhere', workspaces: ['other'] });
    const named = await helloWorker(app, { name: 'named', workspaces: ['work'] });
    const listed = await helloWorker(app, { name: 'listed' });
    await db.insert(workspaceWorkers).values({ workspaceId, workerId: listed.workerId });
    await startTask(app.tasks, { workspace: 'work', message: 'go', runnerId });
    expect(await elsewhere.claim()).toBeUndefined();
    // Serves the workspace, but the workspace lists only `listed`.
    expect(await named.claim()).toBeUndefined();
    expect(await listed.claim()).toBeDefined();
  });

  it("follows the runner's harness, model, worker and machine", async () => {
    const { workspaceId } = await seedWorkspace(db, 'work');
    const claude = await seedRunner(db, workspaceId, { name: 'claude', harness: Harness.Claude, model: 'opus' });
    const picky = await helloWorker(app, { name: 'picky', harnesses: [{ name: Harness.AgentCore, models: ['m'] }] });
    const coder = await helloWorker(app, {
      name: 'coder',
      harnesses: [{ name: Harness.Claude, models: ['sonnet'] }],
    });
    const anyClaude = await helloWorker(app, { name: 'any-claude', harnesses: [{ name: Harness.Claude, models: [] }] });
    const task = await startTask(app.tasks, { workspace: 'work', message: 'go', runnerId: claude });
    expect(await picky.claim()).toBeUndefined();
    expect(await coder.claim()).toBeUndefined();
    expect(await anyClaude.claim()).toMatchObject({ taskId: task.id, harness: Harness.Claude, model: 'opus' });

    const [machine] = await db.insert(machines).values({ name: 'elsewhere' }).returning();
    const tied = await seedRunner(db, workspaceId, { name: 'tied', model: 'm', machineId: machine?.id });
    await startTask(app.tasks, { workspace: 'work', message: 'tied', runnerId: tied });
    expect(await picky.claim()).toBeUndefined();
    await db.update(workers).set({ machineId: machine?.id }).where(eq(workers.id, picky.workerId));
    expect(await picky.claim()).toMatchObject({ model: 'm' });
  });

  it('runs a task only on its own runner: once that runner is taken off, nothing takes it and it takes no message', async () => {
    const { workspaceId } = await seedWorkspace(db, 'work');
    const gone = await seedRunner(db, workspaceId, { name: 'gone', model: 'gone-model' });
    const worker = await helloWorker(app, { maxConcurrentRuns: 5 });
    const task = await startTask(app.tasks, { workspace: 'work', message: 'go', runnerId: gone });
    await db.delete(workspaceRunners).where(eq(workspaceRunners.id, gone));
    expect(await worker.claim()).toBeUndefined();
    await expect(sendToTask(app.tasks, task.id, 'again')).rejects.toThrow(/runner was taken off/);
  });
});

describe('steering, stopping and closing', () => {
  it('steers a running task over the channel, and its finish brings the steering back', async () => {
    const { runnerId } = await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    await worker.connect();
    const task = await startTask(app.tasks, { workspace: 'work', message: 'go', runnerId });
    const assignment = await worker.claim();
    if (assignment === undefined) {
      throw new Error('no assignment');
    }
    await sendToTask(app.tasks, task.id, 'faster');
    await vi.waitFor(() =>
      expect(worker.messages).toContainEqual({
        type: ChannelMessageType.Input,
        runId: assignment.runId,
        text: 'faster',
      }),
    );
    await worker.finish(assignment.runId, {
      outcome: RunOutcome.NeedsYou,
      messages: [
        { role: 'user', content: 'faster' },
        { role: 'assistant', content: 'Which file?' },
      ],
    });
    expect((await taskRow(task.id))?.status).toBe(TaskStatus.NeedsYou);
    const messages = await db.select().from(taskMessages).where(eq(taskMessages.taskId, task.id));
    expect(messages).toHaveLength(3);
  });

  it('refuses to steer a running task whose worker is offline', async () => {
    const { runnerId } = await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    const task = await startTask(app.tasks, { workspace: 'work', message: 'go', runnerId });
    await worker.claim();
    await expect(sendToTask(app.tasks, task.id, 'hello?')).rejects.toThrow(/offline/);
  });

  it('stops a running task: cancel on the channel, and its finish keeps it cancelled', async () => {
    const { runnerId } = await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    await worker.connect();
    const task = await startTask(app.tasks, { workspace: 'work', message: 'go', runnerId });
    const assignment = await worker.claim();
    if (assignment === undefined) {
      throw new Error('no assignment');
    }
    expect((await stopTask(app.tasks, task.id)).status).toBe(TaskStatus.Cancelled);
    await vi.waitFor(() =>
      expect(worker.messages).toContainEqual({ type: ChannelMessageType.Cancel, runId: assignment.runId }),
    );
    expect(
      await worker.finish(assignment.runId, { outcome: RunOutcome.Failed, error: RunError.Cancelled, messages: [] }),
    ).toBe(204);
    expect((await taskRow(task.id))?.status).toBe(TaskStatus.Cancelled);
    const [run] = await db.select().from(runs).where(eq(runs.id, assignment.runId));
    expect(run?.status).toBe(RunStatus.Cancelled);
    expect(run?.endedAt).not.toBeNull();

    expect((await retryTask(app.tasks, task.id)).status).toBe(TaskStatus.Queued);
    expect((await closeTask(app.tasks, task.id)).status).toBe(TaskStatus.Done);
    await expect(retryTask(app.tasks, task.id)).rejects.toThrow(/failed or cancelled/);
    await expect(stopTask(app.tasks, task.id)).rejects.toThrow(/queued or running/);
  });
});

describe.each([
  { harness: Harness.Claude, model: 'sonnet' },
  { harness: Harness.OpenCode, model: 'scripted/model-1' },
])('the session of a task on $harness', ({ harness, model }) => {
  /** The session every first run here returns. */
  const SESSION = `${harness}-session-1`;

  /**
   * Seeds a workspace that runs on the harness, two workers that offer it, both online, and a task the first has run
   * once.
   *
   * @returns The workers, the task, its first run, and the workspace.
   */
  async function ranOnce(): Promise<{
    holder: FakeWorker;
    other: FakeWorker;
    taskId: string;
    runId: string;
    workspaceId: string;
  }> {
    const { workspaceId } = await seedWorkspace(db, 'code');
    const runner = await seedRunner(db, workspaceId, { name: 'runner', harness, model });
    const harnesses = [{ name: harness, models: [model] }];
    const holder = await helloWorker(app, { name: 'holder', harnesses });
    const other = await helloWorker(app, { name: 'other', harnesses });
    await holder.connect();
    await other.connect();
    const task = await startTask(app.tasks, { workspace: 'code', message: 'go', runnerId: runner });
    const first = await holder.claim();
    if (first === undefined) {
      throw new Error('no assignment');
    }
    expect(first.harnessSession).toBeNull();
    await holder.finish(first.runId, { outcome: RunOutcome.Idle, messages: [], harnessSession: SESSION });
    return { holder, other, taskId: task.id, runId: first.runId, workspaceId };
  }

  it('goes back to the worker holding it while that worker is online, which is woken first', async () => {
    const { holder, other, taskId, workspaceId } = await ranOnce();
    await sendToTask(app.tasks, taskId, 'next');
    expect(await other.claim()).toBeUndefined();
    expect(await holder.claim()).toMatchObject({ taskId, harnessSession: SESSION });
    expect(await wakeWorkers(app.tasks, workspaceId, holder.workerId)).toEqual([holder.workerId, other.workerId]);
    expect(await wakeWorkers(app.tasks, workspaceId, other.workerId)).toEqual([other.workerId, holder.workerId]);
  });

  it('goes to another worker with no session once the holder is offline', async () => {
    const { holder, other, taskId } = await ranOnce();
    holder.disconnect();
    await vi.waitFor(() => expect(app.tasks.workers.isOnline(holder.workerId)).toBe(false));
    await sendToTask(app.tasks, taskId, 'next');
    expect(await other.claim()).toMatchObject({ taskId, harnessSession: null });
  });

  it('is released on its worker when the task is closed or stopped', async () => {
    const { holder, taskId, runId } = await ranOnce();
    await closeTask(app.tasks, taskId);
    await vi.waitFor(() => expect(holder.messages).toContainEqual({ type: ChannelMessageType.Release, runId }));

    await sendToTask(app.tasks, taskId, 'again');
    holder.messages.length = 0;
    await stopTask(app.tasks, taskId);
    await vi.waitFor(() => expect(holder.messages).toContainEqual({ type: ChannelMessageType.Release, runId }));
  });
});

describe('when a worker goes away', () => {
  it('requeues its task once after the grace, then fails it the second time', async () => {
    const { runnerId } = await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    await worker.connect();
    const task = await startTask(app.tasks, { workspace: 'work', message: 'go', runnerId });
    const first = await worker.claim();
    worker.disconnect();
    await vi.waitFor(async () => expect((await taskRow(task.id))?.status).toBe(TaskStatus.Queued));
    expect((await taskRow(task.id))?.retries).toBe(1);
    const [lost] = await db
      .select()
      .from(runs)
      .where(eq(runs.id, first?.runId ?? ''));
    expect(lost).toMatchObject({ status: RunStatus.Failed, error: 'its worker went away' });

    await worker.connect();
    await worker.claim();
    worker.disconnect();
    await vi.waitFor(async () => expect((await taskRow(task.id))?.status).toBe(TaskStatus.Failed));
  });

  it('keeps the runs of a worker that comes back within the grace', async () => {
    const { runnerId } = await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    await worker.connect();
    const task = await startTask(app.tasks, { workspace: 'work', message: 'go', runnerId });
    await worker.claim();
    worker.disconnect();
    await worker.connect();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await taskRow(task.id))?.status).toBe(TaskStatus.Running);
  });

  it('ends the runs a hello no longer names', async () => {
    const { runnerId } = await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    const task = await startTask(app.tasks, { workspace: 'work', message: 'go', runnerId });
    const assignment = await worker.claim();
    await helloWorker(app, { runs: [] });
    expect((await taskRow(task.id))?.status).toBe(TaskStatus.Queued);
    expect(await worker.finish(assignment?.runId ?? '', { outcome: RunOutcome.Idle, messages: [] })).toBe(404);
  });

  it('gives the workers of runs left open at boot their grace, then requeues', async () => {
    const { runnerId } = await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    const task = await startTask(app.tasks, { workspace: 'work', message: 'go', runnerId });
    await worker.claim();
    // A new process over the same database.
    const rebooted = createTaskRuntime({ db, publicUrl: app.base, workerSettings: { reconnectGraceMs: 50 } });
    expect(await recoverOpenRuns(rebooted)).toBe(1);
    await vi.waitFor(async () => expect((await taskRow(task.id))?.status).toBe(TaskStatus.Queued));
    rebooted.stop();
  });
});
