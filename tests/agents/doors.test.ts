import { progressEvent } from '@cubicecho/agent-core';
import { HttpStatus } from '@cubicecho/server-kit/http';
import { eq } from 'drizzle-orm';
import { type Assignment, ChannelMessageType, RunOutcome } from '../../protocol/worker.ts';
import { RUN_ID_HEADER, TASK_ID_HEADER } from '../../server/agents/chat.ts';
import { AGENTS_PATH } from '../../server/agents/doors.ts';
import { tasks } from '../../server/db/tables/tasks.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { TaskStatus } from '../../server/tasks/vocabulary.ts';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import {
  type FakeWorker,
  helloWorker,
  post,
  seedRunner,
  seedWorkspace,
  startTestApp,
  type TestApp,
} from '../tasks/fixtures.ts';
import { DONE, readStream } from './stream.ts';

let db: TestDb;
let app: TestApp;
let worker: FakeWorker;

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await closeTestDb(db);
});
beforeEach(async () => {
  await resetTestDb(db);
  app = await startTestApp(db);
  await seedWorkspace(db, 'work');
  worker = await helloWorker(app);
  await worker.connect();
});
afterEach(async () => {
  worker.disconnect();
  await app.close();
});

/**
 * Posts a chat call to `/agents`.
 *
 * @param body - The body.
 * @param [headers] - Extra headers, such as `X-Task-Id`.
 * @param [signal] - Hangs up.
 * @returns The response.
 */
function chat(body: unknown, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<Response> {
  return fetch(`${app.base}${AGENTS_PATH}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    ...(signal === undefined ? {} : { signal }),
  });
}

/**
 * Waits for the worker to be woken, then claims.
 *
 * @param wakes - How many wakes it should have had by now.
 * @returns The assignment.
 */
async function claimOnWake(wakes: number): Promise<Assignment> {
  await vi.waitFor(() =>
    expect(worker.messages.filter((message) => message.type === ChannelMessageType.Wake)).toHaveLength(wakes),
  );
  const assignment = await worker.claim();
  if (assignment === undefined) {
    throw new Error('Nothing to claim.');
  }
  return assignment;
}

/**
 * Reads a task's status.
 *
 * @param taskId - The task.
 * @returns Its status.
 */
async function statusOf(taskId: string): Promise<string | undefined> {
  const [task] = await db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, taskId));
  return task?.status;
}

describe('GET /agents/models', () => {
  it('lists each runner of each workspace as <workspace>/<runner>, owned by the workspace', async () => {
    const [work] = await db.select().from(workspaces).where(eq(workspaces.slug, 'work'));
    await seedRunner(db, work?.id ?? '', { name: 'coder' });
    await db.insert(workspaces).values({ slug: 'empty', name: 'Empty' });

    const response = await fetch(`${app.base}${AGENTS_PATH}/models`);
    expect(await response.json()).toEqual({
      object: 'list',
      data: [
        { id: 'work/coder', object: 'model', created: 0, owned_by: 'work' },
        { id: 'work/model-1', object: 'model', created: 0, owned_by: 'work' },
      ],
    });
  });
});

describe('POST /agents/chat/completions', () => {
  it('makes a task from the whole conversation, its system messages as its prompt, and answers once it settles', async () => {
    const answering = chat({
      model: 'work/model-1',
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'Hello.' },
        { role: 'developer', content: 'Use metric.' },
        { role: 'user', content: 'How tall is it?' },
      ],
    });
    const run = await claimOnWake(1);
    expect(run.systemPrompt).toBe('Be brief.\n\nUse metric.');
    expect(run.messages).toEqual([
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello.' },
      { role: 'user', content: 'How tall is it?' },
    ]);
    await worker.finish(run.runId, {
      outcome: RunOutcome.Idle,
      messages: [{ role: 'assistant', content: '3 m.' }],
      usage: { promptTokens: 5, completionTokens: 2, totalTokens: 7 },
    });

    const response = await answering;
    expect(response.status).toBe(HttpStatus.Ok);
    expect(response.headers.get(TASK_ID_HEADER)).toBe(run.taskId);
    expect(response.headers.get(RUN_ID_HEADER)).toBe(run.runId);
    expect(await response.json()).toMatchObject({
      object: 'chat.completion',
      model: 'work/model-1',
      choices: [{ message: { role: 'assistant', content: '3 m.' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
    });
    const [task] = await db.select().from(tasks).where(eq(tasks.id, run.taskId));
    expect(task).toMatchObject({
      title: 'How tall is it?',
      systemPrompt: 'Be brief.\n\nUse metric.',
      runnerId: expect.any(String),
    });
  });

  it("runs on the runner its name names, and continues a task by X-Task-Id with the call's last user message", async () => {
    const [work] = await db.select().from(workspaces).where(eq(workspaces.slug, 'work'));
    const coder = await seedRunner(db, work?.id ?? '', { name: 'coder' });
    const first = chat({ model: 'work/coder', messages: [{ role: 'user', content: 'Fix it' }] });
    const run = await claimOnWake(1);
    expect(run.model).toBe('model-x');
    await worker.finish(run.runId, { outcome: RunOutcome.Idle, messages: [{ role: 'assistant', content: 'Fixed.' }] });
    await first;
    const [task] = await db.select().from(tasks).where(eq(tasks.id, run.taskId));
    expect(task?.runnerId).toBe(coder);

    const again = chat(
      {
        model: 'work/coder',
        messages: [
          { role: 'user', content: 'Fix it' },
          { role: 'assistant', content: 'Fixed.' },
          { role: 'user', content: 'Which file?' },
        ],
      },
      { [TASK_ID_HEADER]: run.taskId },
    );
    const second = await claimOnWake(2);
    expect(second.taskId).toBe(run.taskId);
    expect(second.messages.map((message) => message.content)).toEqual(['Fix it', 'Fixed.', 'Which file?']);
    await worker.finish(second.runId, {
      outcome: RunOutcome.NeedsYou,
      messages: [{ role: 'assistant', content: 'Which repo?' }],
    });
    const answered = await again;
    expect(answered.headers.get(RUN_ID_HEADER)).toBe(second.runId);
    expect(await answered.json()).toMatchObject({ choices: [{ message: { content: 'Which repo?' } }] });
  });

  it('steers a running task, and answers when its run ends', async () => {
    const first = chat({ model: 'work/model-1', messages: [{ role: 'user', content: 'Count' }] });
    const run = await claimOnWake(1);
    const steering = chat(
      { model: 'work/model-1', messages: [{ role: 'user', content: 'Faster' }] },
      { [TASK_ID_HEADER]: run.taskId },
    );
    await vi.waitFor(() =>
      expect(worker.messages).toContainEqual({ type: ChannelMessageType.Input, runId: run.runId, text: 'Faster' }),
    );
    await worker.finish(run.runId, {
      outcome: RunOutcome.Idle,
      messages: [
        { role: 'user', content: 'Faster' },
        { role: 'assistant', content: '1 2 3' },
      ],
    });
    for (const answered of [await first, await steering]) {
      expect(answered.headers.get(RUN_ID_HEADER)).toBe(run.runId);
      expect(await answered.json()).toMatchObject({ choices: [{ message: { content: '1 2 3' } }] });
    }
  });

  it('refuses tools, an unknown agent, a task it does not have, and a conversation that asks nothing', async () => {
    const tooled = await chat({
      model: 'work/model-1',
      messages: [{ role: 'user', content: 'x' }],
      tools: [{ type: 'function', function: { name: 'mine', parameters: {} } }],
    });
    expect(tooled.status).toBe(HttpStatus.BadRequest);
    expect(await tooled.json()).toMatchObject({ error: { code: 'invalid_request', param: 'tools' } });

    const unknown = await chat({ model: 'work/nobody', messages: [{ role: 'user', content: 'x' }] });
    expect(unknown.status).toBe(HttpStatus.NotFound);
    expect(await unknown.json()).toMatchObject({ error: { code: 'model_not_found', param: 'model' } });

    const missing = await chat(
      { model: 'work/model-1', messages: [{ role: 'user', content: 'x' }] },
      { [TASK_ID_HEADER]: '0190a5b2-0000-7000-8000-000000000000' },
    );
    expect(missing.status).toBe(HttpStatus.NotFound);

    const asksNothing = await chat({ model: 'work/model-1', messages: [{ role: 'system', content: 'Be brief.' }] });
    expect(asksNothing.status).toBe(HttpStatus.BadRequest);
    expect(await asksNothing.json()).toMatchObject({ error: { param: 'messages' } });
  });

  it('streams each run event as it is stored, then the answer, the usage, the stop and [DONE]', async () => {
    const answering = chat({ model: 'work/model-1', stream: true, messages: [{ role: 'user', content: 'Hi' }] });
    const run = await claimOnWake(1);
    // Stored before the stream has started reading: the follow reads them back from the database.
    await worker.events(run.runId, { events: [{ kind: 'turn' }, { kind: 'output', text: 'Hel' }] });
    const response = await answering;
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(response.headers.get(TASK_ID_HEADER)).toBe(run.taskId);
    expect(response.headers.get(RUN_ID_HEADER)).toBe(run.runId);
    const stream = readStream(response);
    await vi.waitFor(() => expect(stream.lines).toHaveLength(2));
    await worker.events(run.runId, { events: [{ kind: 'output', text: 'lo' }] });
    await vi.waitFor(() => expect(stream.lines).toHaveLength(3));
    await worker.finish(run.runId, {
      outcome: RunOutcome.Idle,
      messages: [{ role: 'assistant', content: 'Hello' }],
      usage: { promptTokens: 3, completionTokens: 1, totalTokens: 4 },
    });
    await stream.ended;

    const events = stream.lines.slice(0, 3).map((line) => progressEvent(line));
    expect(events).toMatchObject([
      { runId: run.runId, seq: 1, kind: 'turn' },
      { runId: run.runId, seq: 2, kind: 'output', text: 'Hel' },
      { runId: run.runId, seq: 3, kind: 'output', text: 'lo' },
    ]);
    expect(stream.lines.slice(3)).toMatchObject([
      { object: 'chat.completion.chunk', choices: [{ delta: { role: 'assistant', content: 'Hello' } }] },
      { choices: [], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
      DONE,
    ]);
    expect(stream.lines.slice(3, -1).map((line) => progressEvent(line))).toEqual([undefined, undefined, undefined]);
  });

  it('answers a failed run as an error: the envelope, or an error chunk and [DONE] on a stream', async () => {
    const plain = chat({ model: 'work/model-1', messages: [{ role: 'user', content: 'x' }] });
    const first = await claimOnWake(1);
    await worker.finish(first.runId, { outcome: RunOutcome.Failed, error: 'the model is down', messages: [] });
    const failed = await plain;
    expect(failed.status).toBe(HttpStatus.BadGateway);
    expect(failed.headers.get(TASK_ID_HEADER)).toBe(first.taskId);
    expect(JSON.stringify(await failed.json())).toContain('the model is down');

    const streamed = chat({ model: 'work/model-1', stream: true, messages: [{ role: 'user', content: 'y' }] });
    const second = await claimOnWake(2);
    const stream = readStream(await streamed);
    await worker.finish(second.runId, { outcome: RunOutcome.Failed, error: 'out of tokens', messages: [] });
    await stream.ended;
    expect(stream.lines).toMatchObject([{ error: { code: 'upstream_failed' } }, DONE]);
    expect(JSON.stringify(stream.lines[0])).toContain('out of tokens');
  });

  it('gives up past the chat timeout, 504 or a notice and [DONE], while the task goes on', async () => {
    app.tasks.taskSettings = { ...app.tasks.taskSettings, chatTimeoutMs: 50 };
    worker.disconnect();
    const late = await chat({ model: 'work/model-1', messages: [{ role: 'user', content: 'x' }] });
    expect(late.status).toBe(HttpStatus.GatewayTimeout);
    const taskId = late.headers.get(TASK_ID_HEADER) ?? '';
    expect(JSON.stringify(await late.json())).toContain(taskId);
    expect(await statusOf(taskId)).toBe(TaskStatus.Queued);

    const stream = readStream(
      await chat({ model: 'work/model-1', stream: true, messages: [{ role: 'user', content: 'y' }] }),
    );
    await stream.ended;
    expect(stream.lines).toMatchObject([{ error: { code: 'upstream_timeout' } }, DONE]);
  });

  it('does not stop the task when the caller hangs up', async () => {
    const hangUp = new AbortController();
    const response = await (async () => {
      const answering = chat(
        { model: 'work/model-1', stream: true, messages: [{ role: 'user', content: 'x' }] },
        {},
        hangUp.signal,
      );
      await claimOnWake(1);
      return answering;
    })();
    const taskId = response.headers.get(TASK_ID_HEADER) ?? '';
    const runId = response.headers.get(RUN_ID_HEADER) ?? '';
    hangUp.abort();
    await worker.events(runId, { events: [{ kind: 'output', text: 'still here' }] });
    expect(await statusOf(taskId)).toBe(TaskStatus.Running);
    expect(worker.messages.some((message) => message.type === ChannelMessageType.Cancel)).toBe(false);
    expect(
      await worker.finish(runId, { outcome: RunOutcome.Idle, messages: [{ role: 'assistant', content: 'ok' }] }),
    ).toBe(HttpStatus.NoContent);
    expect(await statusOf(taskId)).toBe(TaskStatus.Idle);
  });
});

describe('GET /agents/tasks/:id/events', () => {
  it("replays a run's stored events after a seq, follows its live ones, and ends with [DONE] when it does", async () => {
    const answering = chat({ model: 'work/model-1', stream: true, messages: [{ role: 'user', content: 'x' }] });
    const run = await claimOnWake(1);
    readStream(await answering);
    await worker.events(run.runId, {
      events: [{ kind: 'turn' }, { kind: 'output', text: 'a' }, { kind: 'output', text: 'b' }],
    });

    const live = await fetch(`${app.base}${AGENTS_PATH}/tasks/${run.taskId}/events?after=1`);
    expect(live.headers.get(RUN_ID_HEADER)).toBe(run.runId);
    const stream = readStream(live);
    await vi.waitFor(() => expect(stream.lines).toHaveLength(2));
    await worker.events(run.runId, { events: [{ kind: 'output', text: 'c' }] });
    await worker.finish(run.runId, { outcome: RunOutcome.Idle, messages: [{ role: 'assistant', content: 'abc' }] });
    await stream.ended;
    expect(stream.lines.slice(0, -1).map((line) => progressEvent(line)?.seq)).toEqual([2, 3, 4]);
    expect(stream.lines.at(-1)).toBe(DONE);

    const caughtUp = readStream(
      await fetch(`${app.base}${AGENTS_PATH}/tasks/${run.taskId}/events?run=${run.runId}&after=3`),
    );
    await caughtUp.ended;
    expect(caughtUp.lines.map((line) => (line === DONE ? DONE : progressEvent(line)?.text))).toEqual(['c', DONE]);
  });

  it('answers 404 for a task or run it does not have', async () => {
    const unknown = await fetch(`${app.base}${AGENTS_PATH}/tasks/nope/events`);
    expect(unknown.status).toBe(HttpStatus.NotFound);
    const answering = chat({ model: 'work/model-1', stream: true, messages: [{ role: 'user', content: 'x' }] });
    const run = await claimOnWake(1);
    readStream(await answering);
    const otherRun = await fetch(`${app.base}${AGENTS_PATH}/tasks/${run.taskId}/events?run=${run.taskId}`);
    expect(otherRun.status).toBe(HttpStatus.NotFound);
  });
});

describe('POST /agents/tasks/:id/stop', () => {
  it('stops a running task and tells its worker, and answers 404 for one it does not have', async () => {
    const answering = chat({ model: 'work/model-1', stream: true, messages: [{ role: 'user', content: 'x' }] });
    const run = await claimOnWake(1);
    const stream = readStream(await answering);

    const stopped = await post(`${app.base}${AGENTS_PATH}/tasks/${run.taskId}/stop`, {});
    expect(stopped.status).toBe(HttpStatus.NoContent);
    expect(await statusOf(run.taskId)).toBe(TaskStatus.Cancelled);
    await vi.waitFor(() =>
      expect(worker.messages).toContainEqual({ type: ChannelMessageType.Cancel, runId: run.runId }),
    );
    await stream.ended;
    expect(stream.lines).toMatchObject([{ error: { code: 'upstream_failed' } }, DONE]);

    const unknown = await post(`${app.base}${AGENTS_PATH}/tasks/${run.runId}/stop`, {});
    expect(unknown.status).toBe(HttpStatus.NotFound);
  });
});
