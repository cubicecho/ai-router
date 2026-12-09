import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RunEventKind } from '@cubicecho/agent-core';
import { HttpStatus } from '@cubicecho/server-kit/http';
import { closeTestDb, createTestDb, type TestDb } from '../helpers.ts';
import { startTestApp, type TestApp } from '../tasks/fixtures.ts';
import { type Answered, askAgent } from './agents.ts';
import { createWorkspace, gql, readTask, setRunners, transcriptOf } from './graphql.ts';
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

/**
 * Asks the workspace's agent, with what the worker said on a failure.
 *
 * @param ask - The call.
 * @returns Its answer, once it is 200.
 */
async function answered(ask: Promise<Answered>): Promise<Answered> {
  const answer = await ask;
  if (answer.status !== HttpStatus.Ok) {
    throw new Error(`The agent answered ${answer.status}: ${answer.content}\nThe worker said:\n${workerOutput}`);
  }
  return answer;
}

describe('end to end, on agent-core', () => {
  it(
    'runs a task from a conversation with a tool call, streams and stores its events and answer, and continues it',
    async () => {
      const first = await answered(
        askAgent(
          app.base,
          'work/model-1',
          [
            { role: 'system', content: 'Be brief.' },
            { role: 'user', content: 'Echo hi, then answer.' },
          ],
          { stream: true },
        ),
      );
      expect(first.content).toBe('Answer 2');
      const done = await readTask(app.base, first.taskId);
      expect(done.status).toBe('idle');

      const [run] = done.runs;
      expect(run).toMatchObject({
        id: first.runId,
        status: 'completed',
        harness: 'agent-core',
        workerName: 'e2e-worker',
      });
      const kinds = run?.events.map((event) => event.kind) ?? [];
      expect(kinds).toContain(RunEventKind.ToolCall);
      expect(kinds).toContain(RunEventKind.ToolResult);
      const result = run?.events.find((event) => event.kind === RunEventKind.ToolResult);
      expect(JSON.stringify(result?.data)).toContain('stdio: hi');
      // The stream carried every stored event, in order, under the run's id and seq.
      expect(first.events.map((event) => event.kind)).toEqual(kinds);
      expect(first.events.map((event) => event.seq)).toEqual(kinds.map((_kind, index) => index + 1));
      expect(first.events.every((event) => event.runId === first.runId)).toBe(true);
      // The model was offered the workspace's tools, by the names /mcp gives them, after the caller's prompt.
      const tools = (provider.calls[0]?.tools ?? []) as { function: { name: string } }[];
      const offered = tools.map((tool) => tool.function.name);
      expect(offered).toContain(ECHO_TOOL);
      expect(provider.calls[0]?.messages).toMatchObject([{ role: 'system', content: 'Be brief.' }, {}]);
      expect(transcriptOf(done)).toEqual([
        ['user', 'Echo hi, then answer.'],
        ['assistant', null],
        ['tool', expect.stringContaining('stdio: hi')],
        ['assistant', 'Answer 2'],
      ]);

      const next = await answered(askAgent(app.base, 'work/model-1', 'And again.', { taskId: first.taskId }));
      expect(next).toMatchObject({ taskId: first.taskId, content: 'Answer 3' });
      const continued = await readTask(app.base, first.taskId);
      expect(continued.runs).toHaveLength(2);
      expect(next.runId).toBe(continued.runs[1]?.id);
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
    'answers a plain chat completion on a runner through a task on the worker',
    async () => {
      const answer = await answered(askAgent(app.base, 'work/model-1', 'Quick one.'));
      const expected = `Answer ${provider.calls.length}`;
      expect(answer.content).toBe(expected);
      const task = await readTask(app.base, answer.taskId);
      expect(transcriptOf(task)).toEqual([
        ['user', 'Quick one.'],
        ['assistant', expected],
      ]);
    },
    TASK_TIMEOUT_MS,
  );
});
