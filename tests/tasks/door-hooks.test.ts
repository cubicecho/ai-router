import { eq } from 'drizzle-orm';
import { RunOutcome } from '../../protocol/worker.ts';
import { tasks } from '../../server/db/tables/tasks.ts';
import { createTaskTools } from '../../server/tasks/door-hooks.ts';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import { helloWorker, seedRunner, seedWorkspace, startTestApp, type TestApp } from './fixtures.ts';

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

describe('task tools on /mcp', () => {
  it('lists them, starts a task, reads it, and sends to it', async () => {
    const { workspaceId } = await seedWorkspace(db, 'work');
    await seedRunner(db, workspaceId, { name: 'coder' });
    const tools = createTaskTools(app.tasks);
    expect((await tools.list('work')).map((tool) => tool.name)).toEqual(['start_task', 'get_task', 'send_to_task']);
    expect(await tools.list('nowhere')).toEqual([]);

    const started = await tools.call('work', 'start_task', { message: 'Fix it', runner: 'coder' });
    const { taskId } = JSON.parse(started.content[0]?.text ?? '') as { taskId: string };
    const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
    expect(task?.runnerId).not.toBeNull();

    const worker = await helloWorker(app);
    const assignment = await worker.claim();
    await worker.finish(assignment?.runId ?? '', {
      outcome: RunOutcome.NeedsYou,
      messages: [{ role: 'assistant', content: 'Which one?' }],
    });
    const got = await tools.call('work', 'get_task', { taskId });
    expect(JSON.parse(got.content[0]?.text ?? '')).toMatchObject({ status: 'needs_you', answer: 'Which one?' });

    const sent = await tools.call('work', 'send_to_task', { taskId, text: 'The first.' });
    expect(JSON.parse(sent.content[0]?.text ?? '')).toMatchObject({ status: 'queued' });

    expect(await tools.call('work', 'start_task', { message: 'x', runner: 'nobody' })).toMatchObject({ isError: true });
    expect(await tools.call('work', 'get_task', { taskId: 'nope' })).toMatchObject({ isError: true });
    expect(await tools.call('work', 'send_to_task', { taskId, text: '' })).toMatchObject({ isError: true });
  });
});
