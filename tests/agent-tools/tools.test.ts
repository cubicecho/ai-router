import type { McpHostHandler } from '@cubicecho/mcp-host';
import { BOTH_ERAS, type Client } from '@cubicecho/mcp-host/testing';
import { eq } from 'drizzle-orm';
import { ChannelMessageType, Harness, RunOutcome } from '../../protocol/worker.ts';
import { createAgentToolsDoor } from '../../server/agent-tools/door.ts';
import { AgentTool } from '../../server/agent-tools/vocabulary.ts';
import { servers } from '../../server/db/tables/servers.ts';
import { tasks } from '../../server/db/tables/tasks.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { ensureAgentsServer } from '../../server/servers/builtin.ts';
import { ServerKind } from '../../server/servers/vocabulary.ts';
import { TaskStatus } from '../../server/tasks/vocabulary.ts';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import {
  type FakeWorker,
  helloWorker,
  seedRunner,
  seedWorkspace,
  startTestApp,
  type TestApp,
} from '../tasks/fixtures.ts';

/** How long a check waits in the timeout test. */
const SHORT_WAIT_MS = 100;

let db: TestDb;
let app: TestApp;
let door: McpHostHandler;

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await closeTestDb(db);
});
beforeEach(async () => {
  await resetTestDb(db);
  app = await startTestApp(db);
  door = createAgentToolsDoor(app.tasks);
});
afterEach(async () => {
  await door.close();
  await app.close();
});

/**
 * Switches the built-in `agents` server on for a workspace, making the server first.
 *
 * @param workspaceId - The workspace, which then starts agents.
 */
async function switchAgentsOn(workspaceId: string): Promise<void> {
  await ensureAgentsServer(db);
  const [builtin] = await db.select({ id: servers.id }).from(servers).where(eq(servers.kind, ServerKind.Builtin));
  await db.insert(workspaceServers).values({ workspaceId, serverId: builtin?.id ?? '' });
}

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
 * Reads a result's first text block.
 *
 * @param result - A `tools/call` result.
 * @returns Its text.
 */
function textOf(result: Awaited<ReturnType<Client['callTool']>>): string {
  const [first] = 'content' in result ? result.content : [];
  return first?.type === 'text' ? first.text : '';
}

/**
 * Reads the task id a result names.
 *
 * @param result - A `tools/call` result.
 * @returns Its `structuredContent.task.id`.
 */
function idOf(result: Awaited<ReturnType<Client['callTool']>>): string {
  return String((result.structuredContent as { task: { id: string } }).task.id);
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

describe.each(BOTH_ERAS)('root /mcp tools, %s era', (_era, connect) => {
  let client: Client;

  beforeEach(async () => {
    client = await connect(door);
  });
  afterEach(async () => {
    await client.close();
  });

  it("lists the agents: each workspace's runners by name, with harness and model", async () => {
    const { workspaceId } = await seedWorkspace(db, 'home');
    await seedRunner(db, workspaceId, { name: 'coder', harness: Harness.Claude, model: 'opus' });
    await db.insert(workspaces).values({ slug: 'empty', name: 'No runners' });
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([AgentTool.List, AgentTool.Run]);

    const listed = await client.callTool({ name: AgentTool.List, arguments: {} });
    expect((listed.structuredContent as { agents: unknown[] }).agents).toEqual([
      { name: 'home/coder', workspace: 'home', runner: 'coder', harness: Harness.Claude, model: 'opus' },
      {
        name: 'home/model-1',
        workspace: 'home',
        runner: 'model-1',
        harness: Harness.AgentCore,
        model: 'prov-home/model-1',
      },
    ]);
  });

  /**
   * Starts a task through `run_agent` and reads its id.
   *
   * @param args - What else `run_agent` gets.
   * @returns The task id.
   */
  async function started(args: Record<string, unknown> = {}): Promise<string> {
    const result = await client.callTool({
      name: AgentTool.Run,
      arguments: { agent: 'home/model-1', message: 'Go', ...args },
    });
    return idOf(result);
  }

  /**
   * Calls `run_agent` with a task.
   *
   * @param task - The task id.
   * @param args - What else it gets.
   * @returns The result.
   */
  function onTask(task: string, args: Record<string, unknown> = {}) {
    return client.callTool({ name: AgentTool.Run, arguments: { task, ...args } });
  }

  it('answers a start at once with the task id, on the runner the agent names', async () => {
    const { workspaceId } = await seedWorkspace(db, 'home');
    await seedRunner(db, workspaceId, { name: 'coder', model: 'model-c' });
    const result = await client.callTool({
      name: AgentTool.Run,
      arguments: { agent: 'home/coder', message: 'Fix it', system: 'Be brief.' },
    });
    const taskId = idOf(result);
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toBe(
      `Started task \`${taskId}\` on \`home/coder\`. Call \`run_agent\` with \`{ "task": "${taskId}" }\` to check on it.`,
    );
    expect(result.structuredContent).toMatchObject({ task: { id: taskId, agent: 'home/coder', status: 'queued' } });
    expect(await statusOf(taskId)).toBe(TaskStatus.Queued);

    const worker = await helloWorker(app);
    const run = await claimNext(worker);
    expect(run).toMatchObject({ taskId, model: 'model-c', systemPrompt: 'Be brief.' });
  });

  it('checks: waits for the run to end, then answers with the reply', async () => {
    await seedWorkspace(db, 'home');
    const worker = await helloWorker(app);
    const taskId = await started();
    const run = await claimNext(worker);
    let isAnswered = false;
    const checking = onTask(taskId).finally(() => {
      isAnswered = true;
    });
    await worker.events(run.runId, { events: [{ kind: 'tool-call', id: 'c1', name: 'rooms.list', text: '{}' }] });
    expect(isAnswered).toBe(false);
    await worker.finish(run.runId, {
      outcome: RunOutcome.Idle,
      messages: [{ role: 'assistant', content: 'Fixed.' }],
      usage: { promptTokens: 3, completionTokens: 1, totalTokens: 4 },
    });
    const result = await checking;
    expect(textOf(result)).toBe('Fixed.');
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toMatchObject({
      task: { id: taskId, status: TaskStatus.Idle, workspace: 'home' },
      run: { id: run.runId },
      toolCalls: [{ name: 'rooms.list' }],
      usage: { totalTokens: 4 },
    });
    // An ended task answers a check at once, by its ai-router id or an MCP task id.
    expect(textOf(await onTask(taskId))).toBe('Fixed.');
    expect(textOf(await onTask(`${taskId}.1`))).toBe('Fixed.');
  });

  it('checks: past the wait, says what the task is doing, and the task goes on', async () => {
    await seedWorkspace(db, 'home');
    const shortWait = createAgentToolsDoor(app.tasks, { checkWaitMs: SHORT_WAIT_MS });
    const waiting = await connect(shortWait);
    const taskId = await started();
    const queued = await waiting.callTool({ name: AgentTool.Run, arguments: { task: taskId } });
    expect(textOf(queued)).toContain(`Task \`${taskId}\` on \`home/model-1\` is still working (Queued`);

    const worker = await helloWorker(app);
    const run = await claimNext(worker);
    await worker.events(run.runId, { events: [{ kind: 'tool-call', id: 'c1', name: 'light.turn_on', text: '{}' }] });
    const working = await waiting.callTool({ name: AgentTool.Run, arguments: { task: taskId } });
    expect(textOf(working)).toContain('(tool call: light.turn_on)');
    expect(working.structuredContent).toMatchObject({ task: { id: taskId, status: TaskStatus.Running } });
    expect(await statusOf(taskId)).toBe(TaskStatus.Running);
    await waiting.close();
    await shortWait.close();
  });

  it('answers a question with how to reply, and the reply queues the task again', async () => {
    await seedWorkspace(db, 'home');
    const worker = await helloWorker(app);
    const taskId = await started({ message: 'Light on' });
    const first = await claimNext(worker);
    await worker.finish(first.runId, {
      outcome: RunOutcome.NeedsYou,
      messages: [{ role: 'assistant', content: 'Which room?' }],
    });
    const question = await onTask(taskId);
    expect(textOf(question)).toContain('Which room?');
    expect(textOf(question)).toContain(`{ "task": "${taskId}", "message": "<your answer>" }`);
    expect(question.structuredContent).toMatchObject({ question: 'Which room?', task: { id: taskId } });

    const replied = await onTask(taskId, { message: 'Kitchen' });
    expect(textOf(replied)).toContain('is queued again with the message');
    expect(replied.structuredContent).toMatchObject({ task: { id: taskId, status: TaskStatus.Queued } });
    const second = await claimNext(worker);
    expect(second.taskId).toBe(taskId);
    expect(second.messages.at(-1)).toEqual({ role: 'user', content: 'Kitchen' });
    await worker.finish(second.runId, { outcome: RunOutcome.Idle, messages: [{ role: 'assistant', content: 'On.' }] });
    expect(textOf(await onTask(taskId))).toBe('On.');
  });

  it('continues an idle task: the message queues its next run', async () => {
    await seedWorkspace(db, 'home');
    const worker = await helloWorker(app);
    const taskId = await started();
    const first = await claimNext(worker);
    await worker.finish(first.runId, { outcome: RunOutcome.Idle, messages: [{ role: 'assistant', content: 'One.' }] });
    const continued = await onTask(taskId, { message: 'And again' });
    expect(textOf(continued)).toContain('is queued again');
    const second = await claimNext(worker);
    expect(second.messages.at(-1)).toEqual({ role: 'user', content: 'And again' });
    await worker.finish(second.runId, { outcome: RunOutcome.Idle, messages: [{ role: 'assistant', content: 'Two.' }] });
    expect(textOf(await onTask(taskId))).toBe('Two.');
  });

  it('steers a running task: its run gets the message', async () => {
    await seedWorkspace(db, 'home');
    const worker = await helloWorker(app);
    await worker.connect();
    const taskId = await started();
    const run = await claimNext(worker);
    const steered = await onTask(taskId, { message: 'Faster' });
    expect(textOf(steered)).toContain('is running: its run takes the message now');
    expect(steered.structuredContent).toMatchObject({ task: { id: taskId, status: TaskStatus.Running } });
    await vi.waitFor(() =>
      expect(worker.messages).toContainEqual({ type: ChannelMessageType.Input, runId: run.runId, text: 'Faster' }),
    );
    await worker.finish(run.runId, {
      outcome: RunOutcome.Idle,
      messages: [
        { role: 'user', content: 'Faster' },
        { role: 'assistant', content: 'Done fast.' },
      ],
    });
    expect(textOf(await onTask(taskId))).toBe('Done fast.');
    worker.disconnect();
  });

  it('stops a task, and refuses to stop an ended one', async () => {
    await seedWorkspace(db, 'home');
    const taskId = await started();
    const stopped = await onTask(taskId, { stop: true });
    expect(textOf(stopped)).toBe(`Stopped task \`${taskId}\`: it is cancelled.`);
    expect(await statusOf(taskId)).toBe(TaskStatus.Cancelled);
    const checked = await onTask(taskId);
    expect(checked.isError).toBe(true);
    expect(textOf(checked)).toContain('stopped before it answered');
    const again = await onTask(taskId, { stop: true });
    expect(again.isError).toBe(true);
    expect(textOf(again)).toContain('has ended');
  });

  it('answers a failed run as an error result', async () => {
    await seedWorkspace(db, 'home');
    const worker = await helloWorker(app);
    const taskId = await started();
    const run = await claimNext(worker);
    await worker.finish(run.runId, { outcome: RunOutcome.Failed, error: 'the model is down', messages: [] });
    const result = await onTask(taskId);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('The run failed: the model is down.');
  });

  it('refuses an unknown agent or task, a task of another workspace, an empty message and missing arguments', async () => {
    await seedWorkspace(db, 'home');
    await seedWorkspace(db, 'other');
    const unknown = await client.callTool({ name: AgentTool.Run, arguments: { agent: 'home', message: 'x' } });
    expect(unknown.isError).toBe(true);
    expect(textOf(unknown)).toContain('list_agents');

    const elsewhere = await started({ agent: 'other/model-1' });
    const refused = await onTask(elsewhere, { agent: 'home/model-1', message: 'x' });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain('has no task');
    const noTask = await onTask('nope');
    expect(noTask.isError).toBe(true);
    expect(textOf(noTask)).toBe('There is no task nope.');
    const blank = await client.callTool({ name: AgentTool.Run, arguments: { agent: 'home/model-1', message: '   ' } });
    expect(blank.isError).toBe(true);
    const bare = await client.callTool({ name: AgentTool.Run, arguments: { agent: 'home/model-1' } });
    expect(bare.isError).toBe(true);
    expect(textOf(bare)).toContain('Give `agent` and `message`');
  });

  it('refuses an agent whose workspace has the agents server on, and lists only the others', async () => {
    await seedWorkspace(db, 'home');
    const boss = await seedWorkspace(db, 'boss');
    const before = await started();
    await switchAgentsOn(boss.workspaceId);
    const listed = await client.callTool({ name: AgentTool.List, arguments: {} });
    const names = (listed.structuredContent as { agents: { name: string }[] }).agents.map(({ name }) => name);
    expect(names).toEqual(['home/model-1']);

    const refused = await client.callTool({ name: AgentTool.Run, arguments: { agent: 'boss/model-1', message: 'Go' } });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain('The agent "boss/model-1" takes no work');
    expect(await db.select().from(tasks).where(eq(tasks.workspaceId, boss.workspaceId))).toEqual([]);
    // A task of a workspace that starts agents takes no more messages either.
    const [inBoss] = await db
      .insert(tasks)
      .values({ workspaceId: boss.workspaceId, runnerId: boss.runnerId, title: 'Old', status: TaskStatus.Idle })
      .returning({ id: tasks.id });
    const continued = await onTask(inBoss?.id ?? '', { message: 'More' });
    expect(continued.isError).toBe(true);
    expect(textOf(continued)).toContain('takes no work');
    // An agent elsewhere still takes work.
    expect(await statusOf(before)).toBe(TaskStatus.Queued);
  });

  it('leaves the task going when the client gives up on a check', async () => {
    await seedWorkspace(db, 'home');
    const taskId = await started();
    const giveUp = new AbortController();
    const checking = client.callTool({ name: AgentTool.Run, arguments: { task: taskId } }, { signal: giveUp.signal });
    giveUp.abort();
    await expect(checking).rejects.toThrow();
    expect(await statusOf(taskId)).toBe(TaskStatus.Queued);
  });
});
