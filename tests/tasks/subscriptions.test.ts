import { type ExecutionResult, parse, subscribe } from 'graphql';
import { RunOutcome } from '../../protocol/worker.ts';
import type { GraphQLContext } from '../../server/graphql/context.ts';
import { startTask } from '../../server/tasks/service.ts';
import { createClient, schemaOf } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import { helloWorker, seedWorkspace, startTestApp, type TestApp } from './fixtures.ts';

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
 * Subscribes in-process, over the app's runtime.
 *
 * @param query - The subscription.
 * @returns Its results.
 */
async function follow(query: string): Promise<AsyncIterableIterator<ExecutionResult>> {
  const contextValue: GraphQLContext = { db, box: createTestBox(), tasks: app.tasks };
  const result = await subscribe({ schema: schemaOf(db), document: parse(query), contextValue });
  if (!(Symbol.asyncIterator in result)) {
    throw new Error(`The subscription failed: ${JSON.stringify(result.errors)}`);
  }
  return result;
}

/**
 * Reads the next results of a subscription.
 *
 * @param results - The subscription.
 * @param count - How many.
 * @returns Their data.
 */
async function take(results: AsyncIterableIterator<ExecutionResult>, count: number): Promise<unknown[]> {
  const data: unknown[] = [];
  for (let index = 0; index < count; index += 1) {
    const next = await results.next();
    data.push(next.value?.data);
  }
  return data;
}

describe('the live subscriptions', () => {
  it('tells taskChanged each status a task goes through, with its relations', async () => {
    await seedWorkspace(db, 'work');
    const changes = await follow('subscription { taskChanged(workspace: "work") { title status workspace { slug } } }');
    const worker = await helloWorker(app);
    const task = await startTask(app.tasks, { workspace: 'work', message: 'go' });
    const assignment = await worker.claim();
    await worker.finish(assignment?.runId ?? '', { outcome: RunOutcome.Idle, messages: [] });
    expect(await take(changes, 3)).toEqual(
      ['queued', 'running', 'idle'].map((status) => ({
        taskChanged: { title: task.title, status, workspace: { slug: 'work' } },
      })),
    );
    await changes.return?.();
  });

  it('delivers runEventAdded in order, across batches', async () => {
    await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    const task = await startTask(app.tasks, { workspace: 'work', message: 'go' });
    const events = await follow(`subscription { runEventAdded(taskId: "${task.id}") { seq kind data } }`);
    const assignment = await worker.claim();
    const runId = assignment?.runId ?? '';
    await worker.events(runId, {
      events: [
        { kind: 'thinking', text: 'hm' },
        { kind: 'output', text: 'a' },
      ] as never,
    });
    await worker.events(runId, { events: [{ kind: 'tool-call', name: 'x' }] as never });
    expect(await take(events, 3)).toEqual([
      { runEventAdded: { seq: 1, kind: 'thinking', data: { kind: 'thinking', text: 'hm' } } },
      { runEventAdded: { seq: 2, kind: 'output', data: { kind: 'output', text: 'a' } } },
      { runEventAdded: { seq: 3, kind: 'tool-call', data: { kind: 'tool-call', name: 'x' } } },
    ]);
    await events.return?.();
  });

  it('says whether a worker is online', async () => {
    const worker = await helloWorker(app);
    const client = createClient(db, createTestBox(), app.tasks);
    // Like every hand-written field on a generated type, it needs the id selected.
    const query = '{ workers { id online } }';
    expect(await client.expectOk(query)).toEqual({ workers: [{ id: worker.workerId, online: false }] });
    await worker.connect();
    expect(await client.expectOk(query)).toEqual({ workers: [{ id: worker.workerId, online: true }] });
  });

  it('serves taskChanged over SSE on /graphql, and ends it at shutdown', async () => {
    await seedWorkspace(db, 'work');
    const response = await fetch(`${app.base}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify({ query: 'subscription { taskChanged(workspace: "work") { status } }' }),
    });
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
    // The subscription is live once Yoga has subscribed; a task started after that reaches it.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await startTask(app.tasks, { workspace: 'work', message: 'go' });
    let text = '';
    while (!text.includes('queued')) {
      const chunk = await reader?.read();
      if (chunk === undefined || chunk.done) {
        break;
      }
      text += chunk.value;
    }
    expect(text).toContain('"taskChanged":{"status":"queued"}');
    app.tasks.stop();
    for (;;) {
      const chunk = await reader?.read();
      if (chunk === undefined || chunk.done) {
        break;
      }
    }
  });

  it('runs the task mutations through GraphQL', async () => {
    await seedWorkspace(db, 'work');
    const client = createClient(db, createTestBox(), app.tasks);
    const { startTask: started } = await client.expectOk(
      'mutation { startTask(workspace: "work", message: "Do it", title: "Named") { id title status messages { seq role content } } }',
    );
    expect(started).toMatchObject({
      title: 'Named',
      status: 'queued',
      messages: [{ seq: 1, role: 'user', content: { content: 'Do it' } }],
    });
    const stopped = await client.expectOk(`mutation { stopTask(taskId: "${started.id}") { status } }`);
    expect(stopped.stopTask.status).toBe('cancelled');
    const retried = await client.expectOk(`mutation { retryTask(taskId: "${started.id}") { status } }`);
    expect(retried.retryTask.status).toBe('queued');
    const closed = await client.expectOk(`mutation { closeTask(taskId: "${started.id}") { status } }`);
    expect(closed.closeTask.status).toBe('done');
    const sent = await client.expectOk(`mutation { sendToTask(taskId: "${started.id}", text: "again") { status } }`);
    expect(sent.sendToTask.status).toBe('queued');
    const missing = await client.expectError('mutation { stopTask(taskId: "nope") { status } }');
    expect(missing.code).toBe('NOT_FOUND');
    const workspace = await client.expectError('mutation { startTask(workspace: "nowhere", message: "x") { id } }');
    expect(workspace.code).toBe('NOT_FOUND');
  });
});
