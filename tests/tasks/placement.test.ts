import { ChannelMessageType, RunOutcome } from '../../protocol/worker.ts';
import { sendToTask, startTask } from '../../server/tasks/service.ts';
import { wakeForTask, wakeWorkers } from '../../server/tasks/wake.ts';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import { type FakeWorker, helloWorker, seedWorkspace, startTestApp, type TestApp } from './fixtures.ts';

/** How long a task queued again waits for its last worker here. */
const GRACE_MS = 300;
const WAKE = { type: ChannelMessageType.Wake };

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
  app = await startTestApp(db, {
    worker: { reconnectGraceMs: 100, heartbeatMs: 50 },
    task: { lastWorkerGraceMs: GRACE_MS },
  });
});
afterEach(async () => {
  await app.close();
});

/**
 * Seeds a workspace, two online workers that may run its tasks, and a task the first has run once and finished idle.
 *
 * @returns The workers, the task and its workspace, with every channel's messages so far cleared.
 */
async function ranOnce(): Promise<{
  last: FakeWorker;
  other: FakeWorker;
  task: { id: string; workspaceId: string };
  runnerId: string;
}> {
  const { workspaceId, runnerId } = await seedWorkspace(db, 'work');
  const last = await helloWorker(app, { name: 'last' });
  const other = await helloWorker(app, { name: 'other' });
  await last.connect();
  await other.connect();
  const task = await startTask(app.tasks, { workspace: 'work', message: 'go', runnerId });
  const run = await last.claim();
  if (run === undefined) {
    throw new Error('no assignment');
  }
  await last.finish(run.runId, { outcome: RunOutcome.Idle, messages: [] });
  await vi.waitFor(() => expect(other.messages).toEqual([WAKE]));
  last.messages.length = 0;
  other.messages.length = 0;
  return { last, other, task: { id: task.id, workspaceId }, runnerId };
}

describe('placing a task queued again', () => {
  it('wakes the worker that last ran it alone, and lets the others take it only after the grace', async () => {
    const { last, other, task } = await ranOnce();
    await sendToTask(app.tasks, task.id, 'next');
    await vi.waitFor(() => expect(last.messages).toEqual([WAKE]));
    expect(other.messages).toEqual([]);
    expect(await other.claim()).toBeUndefined();

    await vi.waitFor(() => expect(other.messages).toEqual([WAKE]));
    expect(await other.claim()).toMatchObject({ taskId: task.id });
  });

  it('goes back to the worker that last ran it when that worker claims within the grace', async () => {
    const { last, other, task } = await ranOnce();
    await sendToTask(app.tasks, task.id, 'next');
    expect(await last.claim()).toMatchObject({ taskId: task.id });
    expect(await other.claim()).toBeUndefined();
  });

  it('goes to any worker at once when the one that last ran it is offline', async () => {
    const { last, other, task } = await ranOnce();
    last.disconnect();
    await vi.waitFor(() => expect(app.tasks.workers.isOnline(last.workerId)).toBe(false));
    await sendToTask(app.tasks, task.id, 'next');
    await vi.waitFor(() => expect(other.messages).toEqual([WAKE]));
    expect(await other.claim()).toMatchObject({ taskId: task.id });
  });

  it('goes to any worker at once when the one that last ran it is full', async () => {
    const { last, other, task, runnerId } = await ranOnce();
    await startTask(app.tasks, { workspace: 'work', message: 'busy', runnerId });
    expect(await last.claim()).toBeDefined();
    await vi.waitFor(() => expect(other.messages).toEqual([WAKE]));
    last.messages.length = 0;
    other.messages.length = 0;
    await sendToTask(app.tasks, task.id, 'next');
    expect(last.messages).toEqual([]);
    await vi.waitFor(() => expect(other.messages).toEqual([WAKE]));
    expect(await other.claim()).toMatchObject({ taskId: task.id });
  });
});

describe('waking for a task with no history', () => {
  it('wakes every worker at once, the least busy first', async () => {
    const { runnerId } = await seedWorkspace(db, 'work');
    const busy = await helloWorker(app, { name: 'a-busy', maxConcurrentRuns: 2 });
    const idle = await helloWorker(app, { name: 'b-idle', maxConcurrentRuns: 2 });
    await busy.connect();
    await idle.connect();
    await startTask(app.tasks, { workspace: 'work', message: 'one', runnerId });
    expect(await busy.claim()).toBeDefined();
    const task = await startTask(app.tasks, { workspace: 'work', message: 'two', runnerId });
    expect(await wakeForTask(app.tasks, task)).toEqual([idle.workerId, busy.workerId]);
    expect(await wakeWorkers(app.tasks, task.workspaceId)).toEqual([idle.workerId, busy.workerId]);
    expect(await busy.claim()).toMatchObject({ taskId: task.id });
  });
});
