import type { McpHostHandler } from '@cubicecho/mcp-host';
import { BOTH_ERAS, type Client } from '@cubicecho/mcp-host/testing';
import { eq } from 'drizzle-orm';
import { Harness, RunOutcome } from '../../protocol/worker.ts';
import { createAgentToolsDoor } from '../../server/agent-tools/door.ts';
import { AgentTool } from '../../server/agent-tools/vocabulary.ts';
import { tasks } from '../../server/db/tables/tasks.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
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

/** How long a waiting `run_agent` waits in the timeout test. */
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

  it('lists the agents: each workspace bare, then its runners by name, with harness and model', async () => {
    const { workspaceId } = await seedWorkspace(db, 'home');
    await seedRunner(db, workspaceId, { name: 'coder', harness: Harness.Claude, model: 'opus', isDefault: true });
    await db.insert(workspaces).values({ slug: 'empty', name: 'No runners' });
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([AgentTool.List, AgentTool.Run]);

    const listed = await client.callTool({ name: AgentTool.List, arguments: {} });
    expect((listed.structuredContent as { agents: unknown[] }).agents).toEqual([
      { name: 'home', workspace: 'home', runner: 'coder', harness: Harness.Claude, model: 'opus' },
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

  it('waits for the run and answers with the reply, on the runner the agent names', async () => {
    const { workspaceId } = await seedWorkspace(db, 'home');
    await seedRunner(db, workspaceId, { name: 'coder', model: 'model-c' });
    const worker = await helloWorker(app);
    const calling = client.callTool({
      name: AgentTool.Run,
      arguments: { agent: 'home/coder', message: 'Fix it', system: 'Be brief.' },
    });
    const run = await claimNext(worker);
    expect(run).toMatchObject({ model: 'model-c', systemPrompt: 'Be brief.' });
    await worker.finish(run.runId, {
      outcome: RunOutcome.Idle,
      messages: [{ role: 'assistant', content: 'Fixed.' }],
      usage: { promptTokens: 3, completionTokens: 1, totalTokens: 4 },
    });
    const result = await calling;
    expect(textOf(result)).toBe('Fixed.');
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toMatchObject({
      task: { id: run.taskId, status: TaskStatus.Idle, workspace: 'home' },
      run: { id: run.runId, model: 'model-c' },
      toolCalls: [],
      usage: { totalTokens: 4 },
    });
  });

  it('answers a question with how to reply, and the reply continues the task', async () => {
    await seedWorkspace(db, 'home');
    const worker = await helloWorker(app);
    const asking = client.callTool({ name: AgentTool.Run, arguments: { agent: 'home', message: 'Light on' } });
    const first = await claimNext(worker);
    await worker.finish(first.runId, {
      outcome: RunOutcome.NeedsYou,
      messages: [{ role: 'assistant', content: 'Which room?' }],
    });
    const question = await asking;
    expect(textOf(question)).toContain('Which room?');
    expect(textOf(question)).toContain(`task "${first.taskId}"`);
    expect(question.structuredContent).toMatchObject({ question: 'Which room?', task: { id: first.taskId } });

    const replying = client.callTool({
      name: AgentTool.Run,
      arguments: { agent: 'home', message: 'Kitchen', task: first.taskId },
    });
    const second = await claimNext(worker);
    expect(second.taskId).toBe(first.taskId);
    await worker.finish(second.runId, { outcome: RunOutcome.Idle, messages: [{ role: 'assistant', content: 'On.' }] });
    expect(textOf(await replying)).toBe('On.');
  });

  it('answers a failed run as an error result', async () => {
    await seedWorkspace(db, 'home');
    const worker = await helloWorker(app);
    const calling = client.callTool({ name: AgentTool.Run, arguments: { agent: 'home', message: 'Go' } });
    const run = await claimNext(worker);
    await worker.finish(run.runId, { outcome: RunOutcome.Failed, error: 'the model is down', messages: [] });
    const result = await calling;
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('The run failed: the model is down.');
  });

  it('refuses an unknown agent, a task of another workspace and an empty message', async () => {
    await seedWorkspace(db, 'home');
    await seedWorkspace(db, 'other');
    const unknown = await client.callTool({ name: AgentTool.Run, arguments: { agent: 'home/nobody', message: 'x' } });
    expect(unknown.isError).toBe(true);
    expect(textOf(unknown)).toContain('list_agents');

    const shortWait = createAgentToolsDoor(app.tasks, { waitTimeoutMs: SHORT_WAIT_MS });
    const waiting = await connect(shortWait);
    const elsewhere = await waiting.callTool({ name: AgentTool.Run, arguments: { agent: 'other', message: 'x' } });
    const taskId = String((elsewhere.structuredContent as { task: { id: string } }).task.id);
    const refused = await client.callTool({
      name: AgentTool.Run,
      arguments: { agent: 'home', message: 'x', task: taskId },
    });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain('has no task');
    const blank = await client.callTool({ name: AgentTool.Run, arguments: { agent: 'home', message: '   ' } });
    expect(blank.isError).toBe(true);
    await waiting.close();
    await shortWait.close();
  });

  it('names the task when the wait runs out, and the task goes on', async () => {
    await seedWorkspace(db, 'home');
    const shortWait = createAgentToolsDoor(app.tasks, { waitTimeoutMs: SHORT_WAIT_MS });
    const waiting = await connect(shortWait);
    const result = await waiting.callTool({ name: AgentTool.Run, arguments: { agent: 'home', message: 'Slow' } });
    const taskId = String((result.structuredContent as { task: { id: string } }).task.id);
    expect(textOf(result)).toContain(`Task ${taskId} is still going`);
    expect(await statusOf(taskId)).toBe(TaskStatus.Queued);
    await waiting.close();
    await shortWait.close();
  });

  it('leaves the task going when the client gives up on the call', async () => {
    await seedWorkspace(db, 'home');
    const giveUp = new AbortController();
    const calling = client.callTool(
      { name: AgentTool.Run, arguments: { agent: 'home', message: 'Go' } },
      { signal: giveUp.signal },
    );
    await vi.waitFor(async () => expect(await db.select().from(tasks)).toHaveLength(1));
    giveUp.abort();
    await expect(calling).rejects.toThrow();
    const [task] = await db.select().from(tasks);
    expect(task?.status).toBe(TaskStatus.Queued);
  });
});
