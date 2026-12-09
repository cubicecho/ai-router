import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RunEventKind } from '@cubicecho/agent-core';
import { HttpStatus } from '@cubicecho/server-kit/http';
import { eq } from 'drizzle-orm';
import { tasks } from '../../server/db/tables/tasks.ts';
import { closeTestDb, createTestDb, type TestDb } from '../helpers.ts';
import { startTestApp, type TestApp } from '../tasks/fixtures.ts';
import {
  createWorkspace,
  gql,
  readTask,
  sendToTask,
  setRunners,
  startTask,
  taskReaches,
  transcriptOf,
} from './graphql.ts';
import { SCRIPTED_PROVIDER_KEY, type ScriptedProvider, startScriptedProvider } from './scripted-provider.ts';

// The whole path, as an install runs it: the app on a port with its own address as the public URL, set up over
// /graphql; the worker program as a child process; a provider and an MCP server of its own. Nothing is a stand-in
// but the model, which follows a script.

/** How long a task may take: the worker dials in, claims, and starts a child per run. */
const TASK_TIMEOUT_MS = 30_000;
/** How long a test may take: two tasks in a row. */
const TEST_TIMEOUT_MS = 2 * TASK_TIMEOUT_MS;
const WORKER_MAIN = fileURLToPath(new URL('../../ai-router-worker/main.ts', import.meta.url));
const STDIO_FIXTURE = fileURLToPath(new URL('../fixtures/stdio-server.ts', import.meta.url));
/** The tool the model's first answer calls: the stdio fixture's `echo`, as the workspace's `/mcp` names it. */
const ECHO_TOOL = 'fixture__echo';

let db: TestDb;
let app: TestApp;
let provider: ScriptedProvider;
let worker: ChildProcess;
let root: string;
/** What the worker program printed, for a failure's message. */
let workerOutput = '';

/**
 * Sets the workspace up as a person would on the Settings pages: a provider with its key, a command server with its env,
 * the workspace's model and server, and an `agent-core` runner as its default.
 */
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
  await gql(app.base, 'mutation($id: UUID!, $e: [SecretEntryInput!]!) { setServerEnv(id: $id, env: $e) { id } }', {
    id: createServer.id,
    e: [{ name: 'FIXTURE_SECRET', value: 'sealed' }],
  });
  await gql(app.base, 'mutation($v: CreateWorkspaceServerInput!) { createWorkspaceServer(values: $v) { serverId } }', {
    v: { workspaceId, serverId: createServer.id },
  });
  await setRunners(app.base, 'work', [{ harness: 'agent-core', model: 'scripted/model-1' }]);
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

describe('end to end, on agent-core', () => {
  it(
    'runs a task with a tool call, stores its events and answer, and continues it',
    async () => {
      const taskId = await startTask(app.base, 'work', 'Echo hi, then answer.');
      const done = await taskReaches(app.base, taskId, 'idle', TASK_TIMEOUT_MS).catch((error: unknown) => {
        throw new Error(`${String(error)}\nThe worker said:\n${workerOutput}`);
      });

      const [run] = done.runs;
      expect(run).toMatchObject({ status: 'completed', harness: 'agent-core', workerName: 'e2e-worker' });
      const kinds = run?.events.map((event) => event.kind) ?? [];
      expect(kinds).toContain(RunEventKind.ToolCall);
      expect(kinds).toContain(RunEventKind.ToolResult);
      const result = run?.events.find((event) => event.kind === RunEventKind.ToolResult);
      expect(JSON.stringify(result?.data)).toContain('stdio: hi');
      // The model was offered the workspace's tools, by the names /mcp gives them.
      const tools = (provider.calls[0]?.tools ?? []) as { function: { name: string } }[];
      const offered = tools.map((tool) => tool.function.name);
      expect(offered).toContain(ECHO_TOOL);
      expect(transcriptOf(done)).toEqual([
        ['user', 'Echo hi, then answer.'],
        ['assistant', null],
        ['tool', expect.stringContaining('stdio: hi')],
        ['assistant', 'Answer 2'],
      ]);

      // Nothing sets a task's prompt yet but tests; /agents will set it from the caller's system messages.
      await db.update(tasks).set({ systemPrompt: 'Be brief.' }).where(eq(tasks.id, taskId));
      await sendToTask(app.base, taskId, 'And again.');
      const continued = await taskReaches(app.base, taskId, 'idle', TASK_TIMEOUT_MS);
      expect(continued.runs).toHaveLength(2);
      expect(transcriptOf(continued).slice(-2)).toEqual([
        ['user', 'And again.'],
        ['assistant', 'Answer 3'],
      ]);
      // The second run sent the whole conversation, after the task's system prompt.
      expect(provider.calls[2]?.messages).toMatchObject([{ role: 'system', content: 'Be brief.' }, {}, {}, {}, {}, {}]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "answers /s/<workspace>/v1 on the model 'agent' through a task on the worker",
    async () => {
      const response = await fetch(`${app.base}/s/work/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'agent', messages: [{ role: 'user', content: 'Quick one.' }] }),
      });
      expect(response.status).toBe(HttpStatus.Ok);
      const taskId = response.headers.get('x-task-id');
      const body = (await response.json()) as { choices: { message: { role: string; content: string } }[] };
      const answer = `Answer ${provider.calls.length}`;
      expect(body.choices[0]?.message).toMatchObject({ role: 'assistant', content: answer });
      const task = await readTask(app.base, taskId ?? '');
      expect(transcriptOf(task)).toEqual([
        ['user', 'Quick one.'],
        ['assistant', answer],
      ]);
    },
    TASK_TIMEOUT_MS,
  );
});
