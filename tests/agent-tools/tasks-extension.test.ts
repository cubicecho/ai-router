import type { McpHostHandler } from '@cubicecho/mcp-host';
import { connectModern } from '@cubicecho/mcp-host/testing';
import { eq } from 'drizzle-orm';
import { RunOutcome } from '../../protocol/worker.ts';
import { createAgentToolsDoor } from '../../server/agent-tools/door.ts';
import { McpTaskStatus, TASKS_EXTENSION_ID } from '../../server/agent-tools/vocabulary.ts';
import { tasks } from '../../server/db/tables/tasks.ts';
import { readConversation } from '../../server/tasks/conversation.ts';
import { createTaskRuntime } from '../../server/tasks/runtime.ts';
import { TaskStatus } from '../../server/tasks/vocabulary.ts';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import { type FakeWorker, helloWorker, seedWorkspace, startTestApp, type TestApp } from '../tasks/fixtures.ts';
import { connectTasksClient, type TasksClient } from './tasks-client.ts';

// The Tasks extension on the modern era: a client that declared it. A 2025-era client can't, so it waits instead
// (tools.test.ts runs that on both eras).

let db: TestDb;
let app: TestApp;
let door: McpHostHandler;
let client: TasksClient;

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await closeTestDb(db);
});
beforeEach(async () => {
  await resetTestDb(db);
  app = await startTestApp(db);
  door = createAgentToolsDoor(app.tasks, { pollIntervalMs: 5, taskTtlMs: 60_000 });
  client = await connectTasksClient(door);
});
afterEach(async () => {
  await client.close();
  await door.close();
  await app.close();
});

/**
 * Claims the next run, waiting until there is one.
 *
 * @param worker - The worker.
 * @returns The assignment.
 */
async function claimNext(worker: FakeWorker) {
  return vi.waitFor(async () => {
    const assignment = await worker.claim();
    if (assignment === undefined) {
      throw new Error('Nothing to claim yet.');
    }
    return assignment;
  });
}

/**
 * Starts a run of `work` through `run_agent` and reads its task id.
 *
 * @param args - What else `run_agent` gets.
 * @returns The MCP task's id.
 */
async function startedTask(args: Record<string, unknown> = {}): Promise<string> {
  const answer = await client.runAgent({ agent: 'work/model-1', message: 'Turn on the light', ...args });
  expect(answer.resultType).toBe('task');
  return String(answer.taskId);
}

describe('the Tasks extension on root /mcp', () => {
  it('is advertised, and run_agent answers a task through the codec untouched', async () => {
    await seedWorkspace(db, 'work');
    expect(client.client.getServerCapabilities()?.extensions).toHaveProperty([TASKS_EXTENSION_ID]);

    const answer = await client.runAgent({ agent: 'work/model-1', message: 'Turn on the light' });
    expect(answer).toMatchObject({
      resultType: 'task',
      status: McpTaskStatus.Working,
      ttlMs: 60_000,
      pollIntervalMs: 5,
      statusMessage: expect.stringContaining('waiting for a worker'),
    });
    expect(Date.parse(String(answer.createdAt))).not.toBeNaN();
    expect(Date.parse(String(answer.lastUpdatedAt))).not.toBeNaN();
    const got = await client.get(String(answer.taskId));
    expect(got).toMatchObject({ taskId: answer.taskId, status: McpTaskStatus.Working });
  });

  it('follows the task: working with the latest event, a question, the answer, then the result', async () => {
    await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    const taskId = await startedTask({ system: 'You run a house.' });

    const first = await claimNext(worker);
    expect(first.systemPrompt).toBe('You run a house.');
    expect(first.messages).toEqual([{ role: 'user', content: 'Turn on the light' }]);
    expect(await client.get(taskId)).toMatchObject({
      status: McpTaskStatus.Working,
      statusMessage: 'Running on worker-a.',
    });
    await worker.events(first.runId, { events: [{ kind: 'tool-call', id: 'c1', name: 'rooms.list', text: '{}' }] });
    expect(await client.get(taskId)).toMatchObject({ statusMessage: 'tool call: rooms.list' });
    await worker.finish(first.runId, {
      outcome: RunOutcome.NeedsYou,
      messages: [{ role: 'assistant', content: 'Which room?' }],
    });

    const asking = await client.get(taskId);
    expect(asking).toMatchObject({ status: McpTaskStatus.InputRequired, statusMessage: 'Which room?' });
    const [key, question] = Object.entries(asking.inputRequests as Record<string, unknown>)[0] ?? [];
    expect(question).toMatchObject({
      method: 'elicitation/create',
      params: { mode: 'form', message: 'Which room?', requestedSchema: { required: ['answer'] } },
    });
    await expect(client.update(taskId, { other: { action: 'accept', content: { answer: 'x' } } })).rejects.toThrow(
      /outstanding input request/,
    );
    const acked = await client.update(taskId, {
      [key ?? '']: { action: 'accept', content: { answer: 'The kitchen' } },
    });
    expect(Object.keys(acked).filter((field) => field !== '_meta')).toEqual([]);
    expect(await client.get(taskId)).toMatchObject({ status: McpTaskStatus.Working });

    const second = await claimNext(worker);
    expect(second.messages.at(-1)).toEqual({ role: 'user', content: 'The kitchen' });
    await worker.events(second.runId, {
      events: [
        { kind: 'tool-call', id: 'c2', name: 'light.turn_on', text: '{"room":"kitchen"}' },
        { kind: 'tool-result', id: 'c2', name: 'light.turn_on', text: 'on' },
      ],
    });
    await worker.finish(second.runId, {
      outcome: RunOutcome.Idle,
      messages: [{ role: 'assistant', content: 'The kitchen light is on.' }],
      usage: { promptTokens: 9, completionTokens: 4, totalTokens: 13 },
    });

    const done = await client.get(taskId);
    expect(done).toMatchObject({
      status: McpTaskStatus.Completed,
      result: {
        content: [{ type: 'text', text: 'The kitchen light is on.' }],
        isError: false,
        structuredContent: {
          task: { id: first.taskId, status: TaskStatus.Idle, workspace: 'work' },
          run: { id: second.runId, status: 'completed', worker: 'worker-a' },
          toolCalls: [{ name: 'light.turn_on', arguments: '{"room":"kitchen"}', result: 'on' }],
          usage: { promptTokens: 9, completionTokens: 4, totalTokens: 13 },
        },
      },
    });
  });

  it('holds across a restart: a new runtime and door read the stored task', async () => {
    await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    const taskId = await startedTask();
    const run = await claimNext(worker);
    await worker.finish(run.runId, { outcome: RunOutcome.Idle, messages: [{ role: 'assistant', content: 'Done.' }] });

    const runtime = createTaskRuntime({ db, publicUrl: 'http://127.0.0.1:1' });
    const restarted = createAgentToolsDoor(runtime);
    const later = await connectTasksClient(restarted);
    expect(await later.get(taskId)).toMatchObject({
      status: McpTaskStatus.Completed,
      result: { content: [{ text: 'Done.' }] },
    });
    await later.close();
    await restarted.close();
    runtime.stop();
  });

  it('answers a failed run as a completed error result, and a declined question as a message', async () => {
    await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    const failing = await startedTask();
    const failed = await claimNext(worker);
    await worker.finish(failed.runId, { outcome: RunOutcome.Failed, error: 'the model is down', messages: [] });
    expect(await client.get(failing)).toMatchObject({
      status: McpTaskStatus.Completed,
      result: { isError: true, content: [{ text: 'The run failed: the model is down.' }] },
    });

    const asking = await startedTask();
    const run = await claimNext(worker);
    await worker.finish(run.runId, {
      outcome: RunOutcome.NeedsYou,
      messages: [{ role: 'assistant', content: 'Sure?' }],
    });
    await client.update(asking, { [run.runId]: { action: 'decline' } });
    expect((await readConversation(db, run.taskId)).at(-1)).toEqual({
      role: 'user',
      content: 'The person declined to answer.',
    });
  });

  it('cancels a queued task and a waiting one, and refuses to cancel an ended one or an unknown id', async () => {
    await seedWorkspace(db, 'work');
    const queued = await startedTask();
    expect(await client.cancel(queued)).toMatchObject({ status: McpTaskStatus.Cancelled });
    const [stopped] = await db
      .select()
      .from(tasks)
      .where(eq(tasks.id, queued.split('.')[0] ?? ''));
    expect(stopped?.status).toBe(TaskStatus.Cancelled);
    await expect(client.cancel(queued)).rejects.toThrow(/has ended/);

    const worker = await helloWorker(app);
    const waiting = await startedTask();
    const run = await claimNext(worker);
    await worker.finish(run.runId, { outcome: RunOutcome.NeedsYou, messages: [{ role: 'assistant', content: 'Hm?' }] });
    expect(await client.cancel(waiting)).toMatchObject({ status: McpTaskStatus.Cancelled });

    await expect(client.get('nope')).rejects.toThrow(/no task nope/);
    await expect(client.get(`${run.taskId}.0`)).rejects.toThrow(/no task/);
  });

  it('answers a client that did not declare it with the task id, and a check with the reply', async () => {
    await seedWorkspace(db, 'work');
    const plain = await connectModern(door);
    const worker = await helloWorker(app);
    const started = await plain.callTool({ name: 'run_agent', arguments: { agent: 'work/model-1', message: 'Hi' } });
    const taskId = String((started.structuredContent as { task: { id: string } }).task.id);
    const run = await claimNext(worker);
    await worker.finish(run.runId, { outcome: RunOutcome.Idle, messages: [{ role: 'assistant', content: 'Hello.' }] });
    const checked = await plain.callTool({ name: 'run_agent', arguments: { task: taskId } });
    expect(checked).toMatchObject({ content: [{ type: 'text', text: 'Hello.' }] });
    await plain.close();
  });

  it('continues a task with a message as a new MCP task', async () => {
    await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    const first = await startedTask();
    const run = await claimNext(worker);
    await worker.finish(run.runId, { outcome: RunOutcome.Idle, messages: [{ role: 'assistant', content: 'One.' }] });
    const next = await client.runAgent({ task: run.taskId, message: 'Again' });
    expect(next).toMatchObject({ resultType: 'task', taskId: `${run.taskId}.3`, status: McpTaskStatus.Working });
    expect(await client.get(first)).toMatchObject({ status: McpTaskStatus.Completed });
  });
});
