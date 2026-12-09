import { ErrorCode } from '@cubicecho/server-kit/graphql';
import { asc, eq } from 'drizzle-orm';
import { RunOutcome } from '../../protocol/worker.ts';
import { runs } from '../../server/db/tables/runs.ts';
import { taskMessages } from '../../server/db/tables/task-messages.ts';
import { TASK_HISTORY_DEFAULTS } from '../../server/defaults.ts';
import { endWorkerRuns, RunEnd } from '../../server/runs/report.ts';
import { sendToTask, startTask } from '../../server/tasks/service.ts';
import { createClient, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import { type FakeWorker, helloWorker, seedWorkspace, startTestApp, type TestApp } from './fixtures.ts';

// A task's history, a page at a time: every run and message once, each prompt with the run that was handed it.

let db: TestDb;
let app: TestApp;
let client: TestClient;

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await closeTestDb(db);
});
beforeEach(async () => {
  await resetTestDb(db);
  app = await startTestApp(db);
  client = createClient(db, createTestBox(), app.tasks);
});
afterEach(async () => {
  await app.close();
});

const HISTORY = `
  query History($id: UUID!, $before: String, $limit: Int) {
    task(where: { id: { eq: $id } }) {
      history(before: $before, limit: $limit) {
        runs { id handedSeq timeline { seq } }
        messages { id seq runId role }
        before
        hasMore
      }
    }
  }
`;

/** A page as the test reads it. */
interface Page {
  runs: { id: string; handedSeq: number }[];
  messages: { id: string; seq: number; runId: string | null; role: string }[];
  before: string | null;
  hasMore: boolean;
}

/**
 * Reads one page.
 *
 * @param taskId - The task.
 * @param before - The cursor, or null for the newest page.
 * @returns The page.
 */
async function pageOf(taskId: string, before: string | null): Promise<Page> {
  const data = await client.expectOk(HISTORY, { id: taskId, before });
  return data.task.history;
}

/**
 * Reads every page, newest first.
 *
 * @param taskId - The task.
 * @returns The pages.
 */
async function allPages(taskId: string): Promise<Page[]> {
  const pages: Page[] = [];
  let before: string | null = null;
  do {
    const page = await pageOf(taskId, before);
    pages.push(page);
    before = page.before;
  } while (before !== null);
  return pages;
}

/**
 * Claims the task's next run.
 *
 * @param worker - The worker.
 * @returns The run's id.
 */
async function claimRun(worker: FakeWorker): Promise<string> {
  const assignment = await worker.claim();
  if (assignment === undefined) {
    throw new Error('Nothing to claim.');
  }
  return assignment.runId;
}

/**
 * A task of 25 runs: each answers and is replied to, the third takes a steer, and the fifth is lost by its worker and
 * retried with no prompt. The last reply is still queued.
 *
 * @returns The task.
 */
async function longTask(): Promise<string> {
  await seedWorkspace(db, 'work');
  const worker = await helloWorker(app);
  const task = await startTask(app.tasks, { workspace: 'work', message: 'prompt 1' });
  for (let number = 1; number <= 25; number++) {
    const runId = await claimRun(worker);
    if (number === 5) {
      await endWorkerRuns(app.tasks, worker.workerId, RunEnd.WorkerLostIt);
      continue;
    }
    const steer = number === 3 ? [{ role: 'user' as const, content: 'steer 3' }] : [];
    await worker.finish(runId, {
      outcome: RunOutcome.Idle,
      messages: [...steer, { role: 'assistant', content: `answer ${number}` }],
    });
    await sendToTask(app.tasks, task.id, number === 25 ? 'queued reply' : `prompt ${number + 1}`);
  }
  return task.id;
}

describe("a task's history", () => {
  it('pages over every run and message once, each prompt beside the run that was handed it', async () => {
    const taskId = await longTask();
    const pages = await allPages(taskId);
    expect(pages.map((page) => page.runs.length)).toEqual([10, 10, 5]);
    expect(pages.map((page) => page.hasMore)).toEqual([true, true, false]);
    expect(pages.at(-1)?.before).toBeNull();

    const storedRuns = await db.select().from(runs).where(eq(runs.taskId, taskId)).orderBy(asc(runs.startedAt));
    const oldestFirst = [...pages].reverse();
    expect(oldestFirst.flatMap((page) => page.runs.map((run) => run.id))).toEqual(storedRuns.map((run) => run.id));
    const stored = await db
      .select()
      .from(taskMessages)
      .where(eq(taskMessages.taskId, taskId))
      .orderBy(asc(taskMessages.seq));
    expect(oldestFirst.flatMap((page) => page.messages.map((message) => message.seq))).toEqual(
      stored.map((message) => message.seq),
    );

    // Each prompt is on the page of the first run handed it; the queued reply, handed none, is on the newest.
    for (const [index, page] of pages.entries()) {
      const prompts = page.messages.filter((message) => message.runId === null);
      for (const prompt of prompts) {
        const handedTo = storedRuns.find((run) => run.handedSeq >= prompt.seq);
        const expected =
          handedTo === undefined ? 0 : pages.findIndex((each) => each.runs.some((run) => run.id === handedTo.id));
        expect(index).toBe(expected);
      }
    }
    const texts = new Map(stored.map((message) => [message.id, message.content]));
    expect(texts.get(pages[0]?.messages.at(-1)?.id ?? '')).toEqual({ content: 'queued reply' });
    expect(pages.at(-1)?.messages[0]).toMatchObject({ seq: 1, runId: null, role: 'user' });

    // The fifth run was lost: it stored nothing, and the sixth was handed what it was.
    const [fifth, sixth] = [storedRuns[4], storedRuns[5]];
    expect(stored.filter((message) => message.runId === fifth?.id)).toEqual([]);
    expect(sixth?.handedSeq).toBe(fifth?.handedSeq);
  });

  it('pages by the limit asked, up to the largest', async () => {
    const taskId = await longTask();
    const small = await client.expectOk(HISTORY, { id: taskId, limit: 3 });
    expect(small.task.history.runs).toHaveLength(3);
    const large = await client.expectOk(HISTORY, { id: taskId, limit: TASK_HISTORY_DEFAULTS.maxRunsPerPage + 1 });
    expect(large.task.history).toMatchObject({ hasMore: false, before: null });
    expect(large.task.history.runs).toHaveLength(25);
    const refused = await client.expectError(HISTORY, { id: taskId, limit: 0 });
    expect(refused.code).toBe(ErrorCode.BadUserInput);
  });

  it('has the first prompt, and no runs, before any run', async () => {
    await seedWorkspace(db, 'work');
    const task = await startTask(app.tasks, { workspace: 'work', message: 'go' });
    const page = await pageOf(task.id, null);
    expect(page).toMatchObject({ runs: [], hasMore: false, before: null });
    expect(page.messages).toEqual([expect.objectContaining({ seq: 1, runId: null })]);
  });

  it('refuses a cursor it did not give', async () => {
    await seedWorkspace(db, 'work');
    const task = await startTask(app.tasks, { workspace: 'work', message: 'go' });
    const forged = Buffer.from(JSON.stringify({ startedAt: 'yesterday', id: task.id, seq: 1 })).toString('base64url');
    for (const before of ['not a cursor', forged, '']) {
      const refused = await client.expectError(HISTORY, { id: task.id, before });
      expect(refused).toMatchObject({ code: ErrorCode.BadUserInput, message: expect.stringMatching(/cursor/) });
    }
  });

  it('links what a run’s finish stored to the run, and leaves prompts unlinked', async () => {
    await seedWorkspace(db, 'work');
    const worker = await helloWorker(app);
    const task = await startTask(app.tasks, { workspace: 'work', message: 'go' });
    const runId = await claimRun(worker);
    await worker.finish(runId, {
      outcome: RunOutcome.Idle,
      messages: [
        { role: 'user', content: 'a steer' },
        { role: 'assistant', content: 'done' },
      ],
    });
    await sendToTask(app.tasks, task.id, 'more');
    const stored = await db
      .select({ seq: taskMessages.seq, runId: taskMessages.runId })
      .from(taskMessages)
      .where(eq(taskMessages.taskId, task.id))
      .orderBy(asc(taskMessages.seq));
    expect(stored).toEqual([
      { seq: 1, runId: null },
      { seq: 2, runId },
      { seq: 3, runId },
      { seq: 4, runId: null },
    ]);
    const [run] = await db.select({ handedSeq: runs.handedSeq }).from(runs).where(eq(runs.id, runId));
    expect(run?.handedSeq).toBe(1);
  });
});
