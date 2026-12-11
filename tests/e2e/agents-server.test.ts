import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOTH_ERAS, type Client } from '@cubicecho/mcp-host/testing';
import { AgentTool, McpTaskStatus } from '../../server/agent-tools/vocabulary.ts';
import { AGENTS_SERVER_NAME } from '../../server/consts.ts';
import { ensureAgentsServer } from '../../server/servers/builtin.ts';
import { namespaced } from '../../server/tools/namespace.ts';
import { connectTasksClient } from '../agent-tools/tasks-client.ts';
import { closeTestDb, createTestDb, type TestDb } from '../helpers.ts';
import { startTestApp, type TestApp } from '../tasks/fixtures.ts';
import { createWorkspace, gql, readTask, setRunners, transcriptOf } from './graphql.ts';
import { SCRIPTED_PROVIDER_KEY, type ScriptedProvider, startScriptedProvider } from './scripted-provider.ts';

// A caller hands work to an agent as min-agent does: through the built-in agents server on its own workspace's
// /mcp/w/<workspace>, with the worker program as a child process running the task in another workspace.

/** How long a task may take: the worker dials in, claims, and starts a child per run. */
const TASK_TIMEOUT_MS = 30_000;
const WORKER_MAIN = fileURLToPath(new URL('../../ai-router-worker/main.ts', import.meta.url));
const STDIO_FIXTURE = fileURLToPath(new URL('../fixtures/stdio-server.ts', import.meta.url));
/** The tool the model's first answer calls: the stdio fixture's `echo`, as the run's workspace's `/mcp` names it. */
const ECHO_TOOL = 'fixture__echo';
const RUN_TOOL = namespaced(AGENTS_SERVER_NAME, AgentTool.Run);

let db: TestDb;
let app: TestApp;
let provider: ScriptedProvider;
let worker: ChildProcess;
let root: string;
/** What the worker program printed, for a failure's message. */
let workerOutput = '';

/**
 * Sets two workspaces up as a person would: `code` runs agents, on a provider with a command server's tools, and
 * `boss` starts them, with the built-in agents server switched on.
 */
async function setUp(): Promise<void> {
  await ensureAgentsServer(db);
  const codeId = await createWorkspace(app.base, 'code');
  const bossId = await createWorkspace(app.base, 'boss');
  const { createProvider } = await gql(
    app.base,
    'mutation($v: CreateProviderInput!) { createProvider(values: $v) { id } }',
    { v: { name: 'scripted', baseUrl: provider.baseUrl } },
  );
  await gql(app.base, 'mutation($id: UUID!, $k: String) { setProviderApiKey(id: $id, apiKey: $k) { id } }', {
    id: createProvider.id,
    k: SCRIPTED_PROVIDER_KEY,
  });
  const { createServer } = await gql(app.base, 'mutation($v: CreateServerInput!) { createServer(values: $v) { id } }', {
    v: { name: 'fixture', kind: 'command', command: process.execPath, args: [STDIO_FIXTURE] },
  });
  const { servers } = await gql(app.base, '{ servers(where: { kind: { eq: builtin } }) { id } }');
  const link = 'mutation($v: CreateWorkspaceServerInput!) { createWorkspaceServer(values: $v) { serverId } }';
  await gql(app.base, link, { v: { workspaceId: codeId, serverId: createServer.id } });
  await gql(app.base, link, { v: { workspaceId: bossId, serverId: servers[0].id } });
  await setRunners(app.base, 'code', [{ harness: 'agent-core', model: 'scripted/model-1' }]);
}

beforeAll(async () => {
  db = await createTestDb();
  provider = await startScriptedProvider({ name: ECHO_TOOL, arguments: { text: 'hi' } });
  app = await startTestApp(db);
  await setUp();
  root = mkdtempSync(join(tmpdir(), 'e2e-worker-'));
  worker = spawn(process.execPath, [WORKER_MAIN], {
    env: {
      ...process.env,
      AI_ROUTER_URL: app.base,
      WORKER_NAME: 'e2e-worker',
      WORKER_MACHINE: 'e2e-machine',
      WORKER_ROOT: root,
      WORKER_ENABLE_CLAUDE: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  worker.stdout?.on('data', (chunk) => {
    workerOutput += String(chunk);
  });
  worker.stderr?.on('data', (chunk) => {
    workerOutput += String(chunk);
  });
});

afterAll(async () => {
  if (worker.exitCode === null) {
    const exited = new Promise((resolve) => worker.once('exit', resolve));
    worker.kill('SIGTERM');
    await exited;
  }
  await app.close();
  await provider.close();
  await closeTestDb(db);
  rmSync(root, { recursive: true, force: true });
});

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

describe.each(BOTH_ERAS)('end to end through the built-in agents server, %s era', (_era, connect) => {
  it(
    'starts a task on another workspace’s agent, which a worker runs with that workspace’s tools, and checks it to the answer',
    async () => {
      const client = await connect({ fetch: (request) => fetch(request) }, { url: `${app.base}/mcp/w/boss` });
      const started = await client.callTool({
        name: RUN_TOOL,
        arguments: { agent: 'code/model-1', message: 'Echo hi, then answer.' },
      });
      expect(started.isError, textOf(started)).toBeFalsy();
      const taskId = String((started.structuredContent as { task: { id: string } }).task.id);
      let checked = await client.callTool({ name: RUN_TOOL, arguments: { task: taskId } });
      while (textOf(checked).includes('is still working')) {
        checked = await client.callTool({ name: RUN_TOOL, arguments: { task: taskId } });
      }
      await client.close();
      expect(checked.isError, `${textOf(checked)}\nThe worker said:\n${workerOutput}`).toBeFalsy();
      expect(textOf(checked)).toMatch(/^Answer \d+$/);
      // The provider's script calls the echo tool on its first chat only, so only the first era's task has the call.
      const transcript = transcriptOf(await readTask(app.base, taskId));
      expect(transcript.at(0)).toEqual(['user', 'Echo hi, then answer.']);
      expect(transcript.at(-1)).toEqual(['assistant', textOf(checked)]);
      // The run was offered its own workspace's tools, never the agent tools.
      const tools = (provider.calls.at(-1)?.tools ?? []) as { function: { name: string } }[];
      const offered = tools.map((tool) => tool.function.name);
      expect(offered).toContain(ECHO_TOOL);
      expect(offered.some((name) => name.includes(AgentTool.Run))).toBe(false);
    },
    2 * TASK_TIMEOUT_MS,
  );
});

describe('end to end through the built-in agents server, for a client that takes MCP tasks', () => {
  it(
    'answers run_agent with a task handle, which tasks/get follows to the answer',
    async () => {
      const client = await connectTasksClient(
        { fetch: (request) => fetch(request) },
        { url: `${app.base}/mcp/w/boss`, runTool: RUN_TOOL },
      );
      const started = await client.runAgent({ agent: 'code/model-1', message: 'Answer.' });
      expect(started).toMatchObject({ resultType: 'task', status: McpTaskStatus.Working });
      const taskId = String(started.taskId);
      const done = await vi.waitFor(
        async () => {
          const got = await client.get(taskId);
          if (got.status === McpTaskStatus.Working) {
            throw new Error('Still working.');
          }
          return got;
        },
        { timeout: TASK_TIMEOUT_MS, interval: 100 },
      );
      await client.close();
      expect(done, `The worker said:\n${workerOutput}`).toMatchObject({
        status: McpTaskStatus.Completed,
        result: { isError: false, content: [{ type: 'text', text: expect.stringMatching(/^Answer \d+$/) }] },
      });
    },
    2 * TASK_TIMEOUT_MS,
  );
});
