import { eq } from 'drizzle-orm';
import { type Assignment, ChannelMessageType, RunOutcome } from '../../protocol/worker.ts';
import { tasks } from '../../server/db/tables/tasks.ts';
import { TASK_ID_HEADER } from '../../server/models/relay.ts';
import { createRunnerChat, createTaskTools } from '../../server/tasks/door-hooks.ts';
import { TaskStatus } from '../../server/tasks/vocabulary.ts';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import { type FakeWorker, helloWorker, seedRunner, seedWorkspace, startTestApp, type TestApp } from './fixtures.ts';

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
  app = await startTestApp(db);
});
afterEach(async () => {
  await app.close();
});

/**
 * Waits for a wake, then claims.
 *
 * @param worker - The worker, its channel open.
 * @param wakes - How many wakes it should have had by now.
 * @returns The assignment.
 */
async function claimOnWake(worker: FakeWorker, wakes: number): Promise<Assignment> {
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
 * A chat request body.
 *
 * @param text - The user's message.
 * @param [stream] - Whether it asks for a stream.
 * @returns The body.
 */
function chat(text: string, stream = false): object {
  return {
    model: 'agent',
    stream,
    messages: [
      { role: 'system', content: 'ignored' },
      { role: 'user', content: text },
    ],
  };
}

describe('runners on /v1', () => {
  it('lists agent and the workspace runners, and none for an unknown workspace', async () => {
    const { workspaceId } = await seedWorkspace(db, 'work');
    await seedRunner(db, workspaceId, { name: 'coder' });
    const runnerChat = createRunnerChat(app.tasks);
    expect(await runnerChat.listRunnerModels('work')).toEqual([{ id: 'agent' }, { id: 'coder' }, { id: 'model-1' }]);
    expect(await runnerChat.listRunnerModels('nowhere')).toEqual([]);
  });

  it('runs a completion as a task, answers with its last assistant message, and continues it by X-Task-Id', async () => {
    await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    await worker.connect();
    const runnerChat = createRunnerChat(app.tasks);
    const signal = new AbortController().signal;

    const answering = runnerChat.complete({
      workspaceSlug: 'work',
      model: 'agent',
      taskId: null,
      body: chat('Hi'),
      signal,
    });
    const first = await claimOnWake(worker, 1);
    expect(first.messages).toEqual([{ role: 'user', content: 'Hi' }]);
    await worker.finish(first.runId, {
      outcome: RunOutcome.Idle,
      messages: [{ role: 'assistant', content: 'Hello!' }],
      usage: { promptTokens: 5, completionTokens: 2, totalTokens: 7 },
    });
    const response = await answering;
    expect(response?.status).toBe(200);
    expect(response?.headers.get(TASK_ID_HEADER)).toBe(first.taskId);
    expect(await response?.json()).toMatchObject({
      object: 'chat.completion',
      model: 'agent',
      choices: [{ message: { role: 'assistant', content: 'Hello!' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
    });

    const streaming = runnerChat.complete({
      workspaceSlug: 'work',
      model: 'agent',
      taskId: first.taskId,
      body: chat('Again', true),
      signal,
    });
    const second = await claimOnWake(worker, 2);
    expect(second.taskId).toBe(first.taskId);
    expect(second.messages).toHaveLength(3);
    await worker.finish(second.runId, {
      outcome: RunOutcome.Idle,
      messages: [{ role: 'assistant', content: 'Again!' }],
    });
    const streamed = await streaming;
    expect(streamed?.headers.get('content-type')).toBe('text/event-stream');
    const text = (await streamed?.text()) ?? '';
    expect(text.endsWith('data: [DONE]\n\n')).toBe(true);
    expect(JSON.parse(text.split('\n\n')[0]?.slice('data: '.length) ?? '')).toMatchObject({
      object: 'chat.completion.chunk',
      choices: [{ delta: { content: 'Again!' }, finish_reason: 'stop' }],
    });
  });

  it('answers undefined for a model that names no runner, and refuses a task of another workspace', async () => {
    await seedWorkspace(db, 'work');
    await seedWorkspace(db, 'other');
    const runnerChat = createRunnerChat(app.tasks);
    const signal = new AbortController().signal;
    expect(
      await runnerChat.complete({ workspaceSlug: 'work', model: 'prov/model', taskId: null, body: chat('x'), signal }),
    ).toBeUndefined();
    const [elsewhere] = await createTaskTools(app.tasks)
      .call('other', 'start_task', { message: 'x' })
      .then((answer) => answer.content.map((block) => JSON.parse(block.text) as { taskId: string }));
    const refused = await runnerChat.complete({
      workspaceSlug: 'work',
      model: 'agent',
      taskId: elsewhere?.taskId ?? null,
      body: chat('x'),
      signal,
    });
    expect(refused?.status).toBe(404);
  });

  it('answers 502 when the run fails, and 504 past the timeout while the task goes on', async () => {
    await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    await worker.connect();
    const signal = new AbortController().signal;
    const runnerChat = createRunnerChat(app.tasks);
    const failing = runnerChat.complete({
      workspaceSlug: 'work',
      model: 'agent',
      taskId: null,
      body: chat('x'),
      signal,
    });
    const run = await claimOnWake(worker, 1);
    await worker.finish(run.runId, { outcome: RunOutcome.Failed, error: 'the model is down', messages: [] });
    const failed = await failing;
    expect(failed?.status).toBe(502);
    expect(JSON.stringify(await failed?.json())).toContain('the model is down');

    app.tasks.taskSettings = { ...app.tasks.taskSettings, chatTimeoutMs: 50 };
    const late = await runnerChat.complete({
      workspaceSlug: 'work',
      model: 'agent',
      taskId: null,
      body: chat('y'),
      signal,
    });
    expect(late?.status).toBe(504);
    const taskId = late?.headers.get(TASK_ID_HEADER) ?? '';
    const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
    expect(task?.status).toBe(TaskStatus.Queued);
  });
});

describe('task tools on /mcp', () => {
  it('lists them, starts a task, reads it, and sends to it', async () => {
    const { workspaceId } = await seedWorkspace(db, 'work');
    await seedRunner(db, workspaceId, { name: 'coder' });
    const tools = createTaskTools(app.tasks);
    expect((await tools.list('work')).map((tool) => tool.name)).toEqual(['start_task', 'get_task', 'send_to_task']);
    expect(await tools.list('nowhere')).toEqual([]);

    const started = await tools.call('work', 'start_task', { message: 'Fix it', runner: 'coder' });
    const { taskId } = JSON.parse(started.content[0]?.text ?? '') as { taskId: string };
    const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
    expect(task?.runnerId).not.toBeNull();

    const worker = await helloWorker(app);
    const assignment = await worker.claim();
    await worker.finish(assignment?.runId ?? '', {
      outcome: RunOutcome.NeedsYou,
      messages: [{ role: 'assistant', content: 'Which one?' }],
    });
    const got = await tools.call('work', 'get_task', { taskId });
    expect(JSON.parse(got.content[0]?.text ?? '')).toMatchObject({ status: 'needs_you', answer: 'Which one?' });

    const sent = await tools.call('work', 'send_to_task', { taskId, text: 'The first.' });
    expect(JSON.parse(sent.content[0]?.text ?? '')).toMatchObject({ status: 'queued' });

    expect(await tools.call('work', 'start_task', { message: 'x', runner: 'nobody' })).toMatchObject({ isError: true });
    expect(await tools.call('work', 'get_task', { taskId: 'nope' })).toMatchObject({ isError: true });
    expect(await tools.call('work', 'send_to_task', { taskId, text: '' })).toMatchObject({ isError: true });
  });
});
