import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { asc, eq } from 'drizzle-orm';
import type { WorkerConfig } from '../../ai-router-worker/config.ts';
import { type RunningWorker, startWorker } from '../../ai-router-worker/worker.ts';
import { Harness } from '../../protocol/worker.ts';
import { runEvents } from '../../server/db/tables/run-events.ts';
import { runs } from '../../server/db/tables/runs.ts';
import { tasks } from '../../server/db/tables/tasks.ts';
import { readConversation } from '../../server/tasks/conversation.ts';
import { sendToTask, startTask } from '../../server/tasks/service.ts';
import { TaskStatus } from '../../server/tasks/vocabulary.ts';
import { streamAnswer } from '../ai-router-worker/fake-app.ts';
import { closeTestDb, createTestDb, portOf, type TestDb } from '../helpers.ts';
import { seedSpace, startTestApp, type TestApp } from './fixtures.ts';

// The real ai-router-worker against the real app. The space's /v1 and /mcp are stand-ins on their own server, which
// the app's public URL points at: this branch doesn't build those doors.
// TODO: once /v1 and /mcp are merged, point the public URL at the app itself, with a fake provider behind /s/work/v1.

/** How long a run's child may take to start and answer. */
const RUN_TIMEOUT_MS = 15_000;

/**
 * Reads a request's JSON body.
 *
 * @param request - The request.
 * @returns The body.
 */
async function readJson(request: IncomingMessage): Promise<{ id?: unknown; method?: string; params?: unknown }> {
  let text = '';
  for await (const chunk of request) {
    text += String(chunk);
  }
  return text === '' ? {} : JSON.parse(text);
}

/**
 * Answers MCP as a server with no tools.
 *
 * @param request - The request.
 * @param response - The response.
 */
async function answerMcp(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.method !== 'POST') {
    response.writeHead(405).end();
    return;
  }
  const message = await readJson(request);
  if (message.id === undefined) {
    response.writeHead(202).end();
    return;
  }
  const result =
    message.method === 'initialize'
      ? {
          protocolVersion: (message.params as { protocolVersion?: string }).protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'stand-in', version: '1.0.0' },
        }
      : { tools: [] };
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
}

let db: TestDb;
let app: TestApp;
let doors: Server;
let worker: RunningWorker | undefined;
/** What the model was sent, each call. */
const modelCalls: unknown[] = [];

beforeAll(async () => {
  db = await createTestDb();
  doors = createServer(async (request, response) => {
    if (request.url === '/s/work/v1/chat/completions') {
      modelCalls.push(await readJson(request));
      streamAnswer(response, `Answer ${modelCalls.length}`);
    } else if (request.url === '/s/work/mcp') {
      await answerMcp(request, response);
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => doors.listen(0, '127.0.0.1', resolve));
  app = await startTestApp(db, {}, `http://127.0.0.1:${portOf(doors)}`);
});

afterAll(async () => {
  await worker?.stop();
  await app.close();
  doors.closeAllConnections();
  await new Promise((resolve) => doors.close(resolve));
  await closeTestDb(db);
});

/**
 * Waits for a task to reach a status.
 *
 * @param taskId - The task.
 * @param status - The status.
 */
async function statusOf(taskId: string, status: TaskStatus): Promise<void> {
  await vi.waitFor(
    async () => {
      const [task] = await db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, taskId));
      expect(task?.status).toBe(status);
    },
    { timeout: RUN_TIMEOUT_MS, interval: 50 },
  );
}

describe('the real worker against the app', () => {
  it('claims a task, runs agent-core, reports events, and continues after a reply', async () => {
    await seedSpace(db, 'work');
    const config: WorkerConfig = {
      appUrl: app.base,
      name: 'real-worker',
      machine: 'test-machine',
      spaces: null,
      maxRuns: 1,
      root: process.cwd(),
      harnesses: [{ name: Harness.AgentCore, models: [] }],
      version: '0.0.0-test',
      claude: null,
    };
    worker = startWorker(config, { settings: { reconnectMinMs: 50, eventFlushMs: 10, sendRetryMs: 10 } });

    const task = await startTask(app.tasks, { space: 'work', message: 'Say hello.' });
    await statusOf(task.id, TaskStatus.Idle);
    const [run] = await db.select().from(runs).where(eq(runs.taskId, task.id));
    expect(run).toMatchObject({ status: 'completed', workerName: 'real-worker', model: 'prov-work/model-1' });
    const events = await db
      .select()
      .from(runEvents)
      .where(eq(runEvents.runId, run?.id ?? ''))
      .orderBy(asc(runEvents.seq));
    expect(events.length).toBeGreaterThan(0);
    expect(events.map((event) => event.seq)).toEqual(events.map((_event, index) => index + 1));

    await sendToTask(app.tasks, task.id, 'And again.');
    await statusOf(task.id, TaskStatus.Idle);
    const conversation = await readConversation(db, task.id);
    expect(conversation.map((message) => [message.role, message.content])).toEqual([
      ['user', 'Say hello.'],
      ['assistant', 'Answer 1'],
      ['user', 'And again.'],
      ['assistant', 'Answer 2'],
    ]);
    // The second call carried the whole conversation, after the space's system prompt.
    expect(modelCalls[1]).toMatchObject({ messages: [{ role: 'system', content: 'Be brief.' }, {}, {}, {}] });
  });
});
