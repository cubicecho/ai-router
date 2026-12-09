import type { Server } from 'node:http';
import { print } from 'graphql';
import { createApp } from '../../server/app.ts';
import { SpaceTasksDocument, TaskPageDocument } from '../../web/__generated__/graphql.ts';
import { TASK_PAGE_DEFAULTS } from '../../web/defaults.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, type TestDb } from '../helpers.ts';

// The task pages' reads, sent over HTTP with the pages' own limits, so the server's cost cap is applied to them: a
// read the cap refuses shows "Could not load" before any row is read.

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

  it('reads a task page within the cost cap', async () => {
    const variables = {
      id: '01a2585e-8ee5-713d-99c5-336d38d18b7e',
      messageLimit: TASK_PAGE_DEFAULTS.messageLimit,
      runLimit: TASK_PAGE_DEFAULTS.runLimit,
    };
    await expect(errorsOf(print(TaskPageDocument), variables)).resolves.toEqual([]);
  });

  it('reads a space’s task list within the cost cap', async () => {
    const variables = { slug: 'default', where: {}, limit: TASK_PAGE_DEFAULTS.listLimit };
    await expect(errorsOf(print(SpaceTasksDocument), variables)).resolves.toEqual([]);
  });
});
