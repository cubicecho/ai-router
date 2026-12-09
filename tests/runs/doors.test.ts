import { HttpStatus } from '@cubicecho/server-kit/http';
import { ChannelMessageType, RunOutcome, WORKER_DOORS } from '../../protocol/worker.ts';
import { RUNS_PATH } from '../../server/runs/doors.ts';
import { startTask } from '../../server/tasks/service.ts';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import { type FakeWorker, helloWorker, post, seedSpace, startTestApp, type TestApp } from '../tasks/fixtures.ts';
import { attach } from './attach.ts';

/** An id no run has. */
const UNKNOWN_RUN = '00000000-0000-7000-8000-000000000000';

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
  app = await startTestApp(db, { worker: { reconnectGraceMs: 60_000, heartbeatMs: 50 } });
});
afterEach(async () => {
  await app.close();
});

/**
 * Starts a task and has a worker claim it.
 *
 * @returns The worker, its channel open, and the run's id.
 */
async function claimedRun(): Promise<{ worker: FakeWorker; runId: string }> {
  await seedSpace(db, 'work');
  const worker = await helloWorker(app);
  await worker.connect();
  await startTask(app.tasks, { space: 'work', message: 'Go.' });
  const assignment = await worker.claim();
  if (assignment === undefined) {
    throw new Error('Nothing to claim.');
  }
  return { worker, runId: assignment.runId };
}

/**
 * Posts terminal output as the worker does.
 *
 * @param runId - The run.
 * @param text - The output.
 * @returns The door's status.
 */
async function print(runId: string, text: string): Promise<number> {
  const response = await fetch(`${app.base}${WORKER_DOORS.terminal(runId)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: text,
  });
  return response.status;
}

describe('GET /runs/:runId/terminal', () => {
  it('replays what the run printed, then streams what it prints next', async () => {
    const { runId } = await claimedRun();
    expect(await print(runId, 'before ')).toBe(HttpStatus.NoContent);
    const attached = await attach(app.base, runId);
    expect(attached.status).toBe(HttpStatus.Ok);
    await vi.waitFor(() => expect(attached.text()).toBe('before '));
    await print(runId, 'after');
    await vi.waitFor(() => expect(attached.text()).toBe('before after'));
    attached.close();
  });

  it('keeps taking a finished run’s output, as a needs_you terminal stays open', async () => {
    const { worker, runId } = await claimedRun();
    expect(await worker.finish(runId, { outcome: RunOutcome.NeedsYou, messages: [] })).toBe(HttpStatus.NoContent);
    expect(await print(runId, 'still here')).toBe(HttpStatus.NoContent);
    const attached = await attach(app.base, runId);
    await vi.waitFor(() => expect(attached.text()).toBe('still here'));
    attached.close();
  });

  it('ends the stream when the app stops', async () => {
    const { runId } = await claimedRun();
    const attached = await attach(app.base, runId);
    app.tasks.stop();
    await vi.waitFor(() => expect(attached.isEnded()).toBe(true));
  });

  it.each([UNKNOWN_RUN, 'not-a-uuid'])('answers 404 for a run that does not exist (%s)', async (runId) => {
    expect((await attach(app.base, runId)).status).toBe(HttpStatus.NotFound);
    expect(await print(runId, 'lost')).toBe(HttpStatus.NotFound);
  });
});

describe('POST /runs/:runId/keys and /resize', () => {
  it("send the keys and the size to the run's worker, even after the run finished", async () => {
    const { worker, runId } = await claimedRun();
    const data = Buffer.from('y\r').toString('base64');
    expect((await post(`${app.base}${RUNS_PATH}/${runId}/keys`, { data })).status).toBe(HttpStatus.NoContent);
    await worker.finish(runId, { outcome: RunOutcome.NeedsYou, messages: [] });
    const resize = await post(`${app.base}${RUNS_PATH}/${runId}/resize`, { cols: 100, rows: 30 });
    expect(resize.status).toBe(HttpStatus.NoContent);
    await vi.waitFor(() =>
      expect(worker.messages).toEqual(
        expect.arrayContaining([
          { type: ChannelMessageType.Keys, runId, data },
          { type: ChannelMessageType.Resize, runId, cols: 100, rows: 30 },
        ]),
      ),
    );
  });

  it('answer 409 while the worker is offline', async () => {
    const { worker, runId } = await claimedRun();
    worker.disconnect();
    await vi.waitFor(() => expect(app.tasks.workers.isOnline(worker.workerId)).toBe(false));
    const keys = await post(`${app.base}${RUNS_PATH}/${runId}/keys`, { data: 'eQ==' });
    expect(keys.status).toBe(HttpStatus.Conflict);
    const resize = await post(`${app.base}${RUNS_PATH}/${runId}/resize`, { cols: 80, rows: 24 });
    expect(resize.status).toBe(HttpStatus.Conflict);
  });

  it('answer 404 for a run that does not exist', async () => {
    expect((await post(`${app.base}${RUNS_PATH}/${UNKNOWN_RUN}/keys`, { data: 'eQ==' })).status).toBe(
      HttpStatus.NotFound,
    );
    expect((await post(`${app.base}${RUNS_PATH}/nope/resize`, { cols: 80, rows: 24 })).status).toBe(
      HttpStatus.NotFound,
    );
  });

  it.each([
    ['keys', { data: 'not base64!' }],
    ['keys', { data: '' }],
    ['resize', { cols: 0, rows: 24 }],
    ['resize', { cols: 80.5, rows: 24 }],
  ])('answer 400 for a %s body that does not fit: %j', async (door, body) => {
    const { runId } = await claimedRun();
    expect((await post(`${app.base}${RUNS_PATH}/${runId}/${door}`, body)).status).toBe(HttpStatus.BadRequest);
  });

  it('refuse a body over the limit', async () => {
    const { runId } = await claimedRun();
    const data = Buffer.alloc(100_000).toString('base64');
    expect((await post(`${app.base}${RUNS_PATH}/${runId}/keys`, { data })).status).toBe(HttpStatus.PayloadTooLarge);
  });
});
