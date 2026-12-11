import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RunEventKind } from '@cubicecho/agent-core';
import { findOnPath } from '../../ai-router-worker/config.ts';
import { McpTaskStatus } from '../../server/agent-tools/vocabulary.ts';
import type { TasksClient } from '../agent-tools/tasks-client.ts';
import { closeTestDb, createTestDb, type TestDb } from '../helpers.ts';
import { startTestApp, type TestApp } from '../tasks/fixtures.ts';
import { type Answered, askAgent, connectAgents } from './agents.ts';
import { createWorkspace, gql, readTask, setRunners, transcriptOf } from './graphql.ts';
import { SCRIPTED_PROVIDER_KEY, type ScriptedProvider, startScriptedProvider } from './scripted-provider.ts';

// The whole path on the `opencode` harness, as agent-core.test.ts runs it on agent-core: the app on a port, the worker
// program as a child process with the real opencode on PATH, a scripted provider behind the app's /v1, the stdio MCP
// fixture behind the workspace's /mcp, and `run_agent` on root /mcp. Skipped where opencode is not on PATH.

/** The real binary, when this machine has it. */
const OPENCODE = findOnPath('opencode', process.env.PATH ?? '');
/** How long a task may take: the worker starts `opencode serve` at its first run. */
const TASK_TIMEOUT_MS = 45_000;
/** How long a test may take: two tasks in a row. */
const TEST_TIMEOUT_MS = 2 * TASK_TIMEOUT_MS;
const WORKER_MAIN = fileURLToPath(new URL('../../ai-router-worker/main.ts', import.meta.url));
const STDIO_FIXTURE = fileURLToPath(new URL('../fixtures/stdio-server.ts', import.meta.url));
/** The stdio fixture's `echo` as the workspace's `/mcp` names it, and as opencode names it: `workspace_<name>`. */
const ECHO_TOOL = 'fixture__echo';
const OPENCODE_ECHO_TOOL = `workspace_${ECHO_TOOL}`;

let db: TestDb;
let app: TestApp;
let provider: ScriptedProvider;
let worker: ChildProcess;
let client: TasksClient;
let root: string;
/** What the worker program printed, for a failure's message. */
let workerOutput = '';

/** Sets the workspace up: a provider with its key, the stdio fixture as its server, and an `opencode` runner. */
async function setUp(): Promise<void> {
  const workspaceId = await createWorkspace(app.base, 'work');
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
  await gql(app.base, 'mutation($v: CreateWorkspaceServerInput!) { createWorkspaceServer(values: $v) { serverId } }', {
    v: { workspaceId, serverId: createServer.id },
  });
  await setRunners(app.base, 'work', [{ harness: 'opencode', model: 'scripted/model-1' }]);
}

/**
 * The messages the provider was sent in one of its calls.
 *
 * @param call - The call's index.
 * @returns Its messages.
 */
function sentTo(call: number): { role: string; content: unknown }[] {
  return (provider.calls[call]?.messages ?? []) as { role: string; content: unknown }[];
}

/**
 * Asks the workspace's agent, with what the worker said on a failure.
 *
 * @param ask - The call.
 * @returns Its answer, once it completed without an error.
 */
async function answered(ask: Promise<Answered>): Promise<Answered> {
  const answer = await ask;
  const isAnswer = answer.status === McpTaskStatus.Completed && !answer.isError;
  if (!isAnswer) {
    throw new Error(`The agent's task is ${answer.status}: ${answer.content}\nThe worker said:\n${workerOutput}`);
  }
  return answer;
}

describe.skipIf(OPENCODE === undefined)('end to end, on opencode', () => {
  beforeAll(async () => {
    db = await createTestDb();
    provider = await startScriptedProvider({ name: OPENCODE_ECHO_TOOL, arguments: { text: 'hi' } });
    app = await startTestApp(db);
    await setUp();
    root = mkdtempSync(join(tmpdir(), 'e2e-opencode-worker-'));
    worker = spawn(process.execPath, [WORKER_MAIN], {
      env: {
        ...process.env,
        AI_ROUTER_URL: app.base,
        WORKER_NAME: 'e2e-opencode-worker',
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
    client = await connectAgents(app.base);
  });

  afterAll(async () => {
    await client?.close();
    if (worker !== undefined && worker.exitCode === null) {
      const exited = new Promise((resolve) => worker.once('exit', resolve));
      worker.kill('SIGTERM');
      await exited;
    }
    await app?.close();
    await provider?.close();
    if (db !== undefined) {
      await closeTestDb(db);
    }
    if (root !== undefined) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it(
    "calls a workspace tool through /mcp/w, finishes idle, and resumes the task's session on its next run",
    async () => {
      const first = await answered(
        askAgent(client, 'work/model-1', 'Echo hi, then answer.', { system: 'Be brief.', timeoutMs: TASK_TIMEOUT_MS }),
      );
      expect(first.content).toBe('Answer 2');
      const done = await readTask(app.base, first.taskId);
      expect(done.status).toBe('idle');
      const [run] = done.runs;
      expect(run).toMatchObject({ status: 'completed', harness: 'opencode', workerName: 'e2e-opencode-worker' });
      const call = run?.events.find((event) => event.kind === RunEventKind.ToolCall);
      expect(call?.data).toMatchObject({ name: ECHO_TOOL });
      const result = run?.events.find((event) => event.kind === RunEventKind.ToolResult);
      expect(JSON.stringify(result?.data)).toContain('stdio: hi');
      // opencode offered the model the workspace's tools and its question tool, nothing of its own.
      const offered = ((provider.calls[0]?.tools ?? []) as { function: { name: string } }[]).map(
        (tool) => tool.function.name,
      );
      expect(offered).toContain(OPENCODE_ECHO_TOOL);
      expect(offered.filter((name) => name !== 'question' && !name.startsWith('workspace_'))).toEqual([]);
      expect(String(sentTo(0)[0]?.content)).toContain('Be brief.');
      expect(transcriptOf(done)).toEqual([
        ['user', 'Echo hi, then answer.'],
        ['assistant', null],
        ['tool', expect.stringContaining('stdio: hi')],
        ['assistant', 'Answer 2'],
      ]);

      const next = await answered(
        askAgent(client, 'work/model-1', 'And again.', { taskId: first.taskId, timeoutMs: TASK_TIMEOUT_MS }),
      );
      expect(next).toMatchObject({ taskId: first.taskId, content: 'Answer 3' });
      const continued = await readTask(app.base, first.taskId);
      expect(continued.runs).toHaveLength(2);
      expect(transcriptOf(continued).slice(-2)).toEqual([
        ['user', 'And again.'],
        ['assistant', 'Answer 3'],
      ]);
      // The second run went into the same opencode session: the model saw the first run's turn as opencode kept it,
      // the tool call included, and the new message alone, not a replay.
      const roles = sentTo(2).map((message) => message.role);
      expect(roles).toEqual(['system', 'user', 'assistant', 'tool', 'assistant', 'user']);
      expect(sentTo(2).at(-1)?.content).toBe('And again.');
    },
    TEST_TIMEOUT_MS,
  );
});
