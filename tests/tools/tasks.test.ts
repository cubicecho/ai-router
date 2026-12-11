import { eq } from 'drizzle-orm';
import { RunOutcome } from '../../protocol/worker.ts';
import { AgentTool, McpTaskStatus, TASKS_EXTENSION_ID } from '../../server/agent-tools/vocabulary.ts';
import { AGENTS_SERVER_NAME } from '../../server/consts.ts';
import { servers } from '../../server/db/tables/servers.ts';
import { tasks } from '../../server/db/tables/tasks.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { ensureAgentsServer } from '../../server/servers/builtin.ts';
import { ServerKind } from '../../server/servers/vocabulary.ts';
import { TaskStatus } from '../../server/tasks/vocabulary.ts';
import { namespaced } from '../../server/tools/namespace.ts';
import { connectTasksClient, type TasksClient } from '../agent-tools/tasks-client.ts';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import { type FakeWorker, helloWorker, seedWorkspace, startTestApp, type TestApp } from '../tasks/fixtures.ts';

// MCP's Tasks extension on a workspace's `/mcp/w/<workspace>`, for the built-in server's `agents__run_agent`. Only a
// modern-era client declares it; one that doesn't is answered as before (builtin.test.ts, on both eras).

/** `run_agent` as a workspace's `/mcp` names it. */
const RUN_TOOL = namespaced(AGENTS_SERVER_NAME, AgentTool.Run);

let db: TestDb;
let app: TestApp;

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(() => closeTestDb(db));
beforeEach(async () => {
  await resetTestDb(db);
  app = await startTestApp(db);
  await ensureAgentsServer(db);
  const [builtin] = await db.select({ id: servers.id }).from(servers).where(eq(servers.kind, ServerKind.Builtin));
  const boss = await seedWorkspace(db, 'boss');
  await seedWorkspace(db, 'code');
  await db.insert(workspaceServers).values({ workspaceId: boss.workspaceId, serverId: builtin?.id ?? '' });
});
afterEach(() => app.close());

/**
 * Connects a Tasks client to a workspace's tools.
 *
 * @param slug - The workspace.
 * @returns The client.
 */
function open(slug: string): Promise<TasksClient> {
  return connectTasksClient(
    { fetch: (request) => fetch(request) },
    { url: `${app.base}/mcp/w/${slug}`, runTool: RUN_TOOL },
  );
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
 * Starts a task on `code` through `agents__run_agent` and reads its MCP task id.
 *
 * @param client - The client.
 * @returns The MCP task's id.
 */
async function startedTask(client: TasksClient): Promise<string> {
  const answer = await client.runAgent({ agent: 'code/model-1', message: 'Fix it' });
  expect(answer).toMatchObject({ resultType: 'task', status: McpTaskStatus.Working });
  return String(answer.taskId);
}

describe('the Tasks extension on a workspace’s /mcp/w/<workspace>', () => {
  it('is declared only where the built-in server is on', async () => {
    const boss = await open('boss');
    const code = await open('code');
    const bossExtensions = boss.client.getServerCapabilities()?.extensions;
    const codeExtensions = code.client.getServerCapabilities()?.extensions ?? {};
    await expect(code.get('nope')).rejects.toThrow();
    await boss.close();
    await code.close();
    expect(bossExtensions).toHaveProperty([TASKS_EXTENSION_ID]);
    expect(codeExtensions).not.toHaveProperty([TASKS_EXTENSION_ID]);
  });

  it('answers agents__run_agent with a task, and follows it through a question to the result', async () => {
    const client = await open('boss');
    const worker = await helloWorker(app);
    const taskId = await startedTask(client);
    expect(await client.get(taskId)).toMatchObject({ taskId, status: McpTaskStatus.Working });

    const first = await claimNext(worker);
    expect(first.mcpUrl).toBe(`${app.base}/mcp/w/code`);
    await worker.finish(first.runId, {
      outcome: RunOutcome.NeedsYou,
      messages: [{ role: 'assistant', content: 'Which file?' }],
    });
    const asking = await client.get(taskId);
    expect(asking).toMatchObject({ status: McpTaskStatus.InputRequired, statusMessage: 'Which file?' });
    const [key] = Object.keys(asking.inputRequests as Record<string, unknown>);
    await client.update(taskId, { [key ?? '']: { action: 'accept', content: { answer: 'main.ts' } } });

    const second = await claimNext(worker);
    expect(second.messages.at(-1)).toEqual({ role: 'user', content: 'main.ts' });
    await worker.finish(second.runId, {
      outcome: RunOutcome.Idle,
      messages: [{ role: 'assistant', content: 'Fixed.' }],
    });
    const done = await client.get(taskId);
    await client.close();
    expect(done).toMatchObject({
      status: McpTaskStatus.Completed,
      result: { content: [{ type: 'text', text: 'Fixed.' }], isError: false },
    });
  });

  it('cancels a task, and refuses one that has ended', async () => {
    const client = await open('boss');
    const taskId = await startedTask(client);
    const cancelled = await client.cancel(taskId);
    await expect(client.cancel(taskId)).rejects.toThrow(/has ended/);
    await client.close();
    expect(cancelled).toMatchObject({ status: McpTaskStatus.Cancelled });
    expect(await db.select({ status: tasks.status }).from(tasks)).toEqual([{ status: TaskStatus.Cancelled }]);
  });

  it('still refuses an agent of a workspace that starts agents', async () => {
    const client = await open('boss');
    const refused = await client.runAgent({ agent: 'boss/model-1', message: 'Go' });
    await client.close();
    expect(refused).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('takes no work') }] });
    expect(refused.resultType).not.toBe('task');
  });
});
