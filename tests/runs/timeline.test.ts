import { foldEvents } from '../../server/runs/timeline.ts';
import { startTask } from '../../server/tasks/service.ts';
import { createClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import { helloWorker, seedWorkspace, startTestApp, type TestApp } from '../tasks/fixtures.ts';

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
 * A stored event row for the fold.
 *
 * @param seq - Its place.
 * @param data - What the worker sent.
 * @returns The row.
 */
function row(seq: number, data: { kind: string } & Record<string, unknown>) {
  return { runId: 'r', seq, kind: data.kind, data, createdAt: new Date(0) };
}

describe('foldEvents', () => {
  it('joins a stretch of one kind in one exchange, keeping the last seq', () => {
    const folded = foldEvents([
      row(1, { kind: 'thinking', text: 'h' }),
      row(2, { kind: 'thinking', text: 'm' }),
      row(3, { kind: 'output', text: 'a' }),
      row(4, { kind: 'output', text: 'b' }),
      row(5, { kind: 'tool-call', name: 'x' }),
      row(6, { kind: 'output', text: 'c' }),
    ]);
    expect(folded.map(({ seq, data }) => ({ seq, data }))).toEqual([
      { seq: 2, data: { kind: 'thinking', text: 'hm' } },
      { seq: 4, data: { kind: 'output', text: 'ab' } },
      { seq: 5, data: { kind: 'tool-call', name: 'x' } },
      { seq: 6, data: { kind: 'output', text: 'c' } },
    ]);
  });

  it('keeps apart other exchanges and nested runs', () => {
    const folded = foldEvents([
      row(1, { kind: 'output', text: 'a', exchange: 'one' }),
      row(2, { kind: 'output', text: 'b', exchange: 'two' }),
      row(3, { kind: 'output', text: 'c', exchange: 'two', via: [{ runId: 'x', callId: 'y' }] }),
    ]);
    expect(folded.map((event) => event.seq)).toEqual([1, 2, 3]);
  });
});

describe('Run.timeline', () => {
  it('serves a run of tokens as blocks', async () => {
    await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    const task = await startTask(app.tasks, { workspace: 'work', message: 'go' });
    const assignment = await worker.claim();
    await worker.events(assignment?.runId ?? '', {
      events: [
        { kind: 'output', text: 'hel' },
        { kind: 'output', text: 'lo' },
        { kind: 'usage', usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 } },
      ] as never,
    });
    const client = createClient(db, createTestBox(), app.tasks);
    const data = await client.expectOk(
      `{ task(where: { id: { eq: "${task.id}" } }) { runs { id timeline { seq kind data } } } }`,
    );
    expect(data.task.runs[0].timeline).toEqual([
      { seq: 2, kind: 'output', data: { kind: 'output', text: 'hello' } },
      {
        seq: 3,
        kind: 'usage',
        data: { kind: 'usage', usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 } },
      },
    ]);
  });
});
