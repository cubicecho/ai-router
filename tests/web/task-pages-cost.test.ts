import type { Server } from 'node:http';
import { assertWithinLimits, OPERATION_LIMIT_DEFAULTS } from '@cubicecho/server-kit/graphql';
import { print } from 'graphql';
import { createApp } from '../../server/app.ts';
import { TaskPageDocument, WorkspaceTasksDocument } from '../../web/__generated__/graphql.ts';
import { TASK_PAGE_DEFAULTS } from '../../web/defaults.ts';
import { schemaOf } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, type TestDb } from '../helpers.ts';

// The task pages' reads, sent over HTTP with the pages' own limits, so the server's cost cap is applied to them: a
// read the cap refuses shows "Could not load" before any row is read.

/** What the cap is divided by to give the most a page of history may cost: a quarter of it. */
const WELL_UNDER = 4;

describe('the task pages’ reads', () => {
  const box = createTestBox();
  let db: TestDb;
  let server: Server;
  let endpoint: string;

  beforeAll(async () => {
    db = await createTestDb();
    server = createApp({ db, box, isProduction: true }).listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    endpoint = `http://127.0.0.1:${portOf(server)}/graphql`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await closeTestDb(db);
  });

  /**
   * Sends one read and returns its errors' messages.
   *
   * @param query - The operation's source.
   * @param variables - Its variables.
   * @returns The messages of its errors; empty when it was allowed.
   */
  async function errorsOf(query: string, variables: Record<string, unknown>): Promise<string[]> {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    const result = (await response.json()) as { errors?: { message: string }[] };
    return (result.errors ?? []).map((error) => error.message);
  }

  it('reads a page of a task’s history within the cost cap, and well under it', async () => {
    const variables = {
      id: '01a2585e-8ee5-713d-99c5-336d38d18b7e',
      before: null,
      runsPerPage: TASK_PAGE_DEFAULTS.runsPerPage,
    };
    await expect(errorsOf(print(TaskPageDocument), variables)).resolves.toEqual([]);
    const operation = { schema: schemaOf(db), document: TaskPageDocument, variables };
    expect(() =>
      assertWithinLimits(operation, { maxCost: OPERATION_LIMIT_DEFAULTS.maxCost / WELL_UNDER }),
    ).not.toThrow();
  });

  it('reads a workspace’s task list within the cost cap', async () => {
    const variables = { slug: 'default', where: {}, limit: TASK_PAGE_DEFAULTS.listLimit };
    await expect(errorsOf(print(WorkspaceTasksDocument), variables)).resolves.toEqual([]);
  });
});
