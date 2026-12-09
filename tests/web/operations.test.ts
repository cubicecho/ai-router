import { type ExecutionResult, parse, print, subscribe } from 'graphql';
import { RunOutcome } from '../../protocol/worker.ts';
import type { GraphQLContext } from '../../server/graphql/context.ts';
import {
  CloseTaskDocument,
  SendToTaskDocument,
  StartTaskDocument,
  TaskChangedDocument,
  TaskPageDocument,
  WorkspaceTasksDocument,
} from '../../web/__generated__/graphql.ts';
import { TASK_PAGE_DEFAULTS } from '../../web/defaults.ts';
import { createClient, schemaOf } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import { helloWorker, seedWorkspace, startTestApp, type TestApp } from '../tasks/fixtures.ts';

// The task pages' own operations, run against the served schema, so a page never asks for what the server refuses.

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

describe("the task pages' operations", () => {
  it('start a task, list it with its latest run, read its story, and reply', async () => {
    await seedWorkspace(db, 'work');
    const client = createClient(db, createTestBox(), app.tasks);
    const started = await client.expectOk(print(StartTaskDocument), { workspace: 'work', message: 'go' });
    const taskId: string = started.startTask.id;

    const worker = await helloWorker(app);
    const assignment = await worker.claim();
    const runId = assignment?.runId ?? '';
    await worker.events(runId, {
      events: [
        { kind: 'output', text: 'Which ' },
        { kind: 'output', text: 'one?' },
      ] as never,
    });
    await worker.finish(runId, {
      outcome: RunOutcome.NeedsYou,
      messages: [{ role: 'assistant', content: 'Which one?' }],
    });

    const listed = await client.expectOk(print(WorkspaceTasksDocument), {
      slug: 'work',
      where: { status: { notInArray: ['done', 'cancelled'] } },
      limit: 200,
    });
    expect(listed.workspace.tasks).toEqual([
      expect.objectContaining({
        id: taskId,
        status: 'needs_you',
        runs: [expect.objectContaining({ id: runId, status: 'needs_you', workerName: expect.any(String) })],
      }),
    ]);

    const page = await client.expectOk(print(TaskPageDocument), {
      id: taskId,
      before: null,
      runsPerPage: TASK_PAGE_DEFAULTS.runsPerPage,
    });
    expect(page.task.runsAggregate.count).toBe(1);
    expect(page.task.history).toMatchObject({ hasMore: false, before: null });
    expect(page.task.history.messages).toEqual([
      expect.objectContaining({ role: 'user', runId: null }),
      expect.objectContaining({ role: 'assistant', runId }),
    ]);
    expect(page.task.history.runs[0]).toMatchObject({ id: runId, handedSeq: 1 });
    expect(page.task.history.runs[0].timeline).toEqual([expect.objectContaining({ kind: 'output', seq: 2 })]);

    const sent = await client.expectOk(print(SendToTaskDocument), { taskId, text: 'the first' });
    expect(sent.sendToTask.status).toBe('queued');
    const closed = await client.expectOk(print(CloseTaskDocument), { taskId });
    expect(closed.closeTask.status).toBe('done');
    const hidden = await client.expectOk(print(WorkspaceTasksDocument), {
      slug: 'work',
      where: { status: { notInArray: ['done', 'cancelled'] } },
      limit: 200,
    });
    expect(hidden.workspace.tasks).toEqual([]);
  });

  it('tell taskChanged with the row the list draws', async () => {
    await seedWorkspace(db, 'work');
    const contextValue: GraphQLContext = { db, box: createTestBox(), tasks: app.tasks };
    const results = await subscribe({
      schema: schemaOf(db),
      document: parse(print(TaskChangedDocument)),
      variableValues: { workspace: 'work' },
      contextValue,
    });
    if (!(Symbol.asyncIterator in results)) {
      throw new Error(JSON.stringify(results.errors));
    }
    const client = createClient(db, createTestBox(), app.tasks);
    await client.expectOk(print(StartTaskDocument), { workspace: 'work', message: 'go', title: 'Go' });
    const next: IteratorResult<ExecutionResult> = await results.next();
    expect(next.value?.errors).toBeUndefined();
    expect(next.value?.data).toEqual({
      taskChanged: expect.objectContaining({ title: 'Go', status: 'queued', runs: [] }),
    });
    await results.return?.();
  });
});
