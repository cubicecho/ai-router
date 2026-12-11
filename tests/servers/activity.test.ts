import path from 'node:path';
import { ErrorCode } from '@cubicecho/server-kit/graphql';
import { servers } from '../../server/db/tables/servers.ts';
import { createWorkspaceTools, type WorkspaceTools } from '../../server/tools/workspace-tools.ts';
import { NOTES_URI } from '../fixtures/fixture-tools.ts';
import { createClient, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, type TestDb } from '../helpers.ts';

const STDIO_FIXTURE = path.join(import.meta.dirname, '../fixtures/stdio-server.ts');
const MISSING_ID = '01900000-0000-7000-8000-000000000000';

const ACTIVITY = `
  query ($id: UUID!, $limit: Int, $method: String, $ok: Boolean) {
    server(where: { id: { eq: $id } }) {
      id
      activity(limit: $limit, method: $method, ok: $ok) {
        id at via workspace method target ok durationMs params result error
      }
    }
  }
`;
const CALL_TOOL = `
  mutation ($id: UUID!, $name: String!, $arguments: JSON) {
    callServerTool(id: $id, name: $name, arguments: $arguments) { error }
  }
`;
const READ_RESOURCE = 'mutation ($id: UUID!, $uri: String!) { readServerResource(id: $id, uri: $uri) { error } }';
const CLEAR = 'mutation ($id: UUID!) { clearServerActivity(id: $id) }';

describe("a server's activity, through GraphQL", () => {
  const box = createTestBox();
  let db: TestDb;
  let tools: WorkspaceTools;
  let client: TestClient;
  let localId: string;

  beforeAll(async () => {
    db = await createTestDb();
    tools = createWorkspaceTools({ db, box });
    client = createClient(db, box, undefined, undefined, tools);
    const [local] = await db
      .insert(servers)
      .values({ name: 'local', kind: 'command', command: process.execPath, args: [STDIO_FIXTURE] })
      .returning();
    if (local === undefined) {
      throw new Error('The server was not inserted.');
    }
    localId = local.id;
  });
  afterAll(async () => {
    await tools.close();
    await closeTestDb(db);
  });

  it('records the tries from its page, newest first, filtered by method and outcome', async () => {
    await client.expectOk(CALL_TOOL, { id: localId, name: 'echo', arguments: { text: 'hi' } });
    await client.expectOk(CALL_TOOL, { id: localId, name: 'missing', arguments: {} });
    await client.expectOk(READ_RESOURCE, { id: localId, uri: NOTES_URI });

    const all = (await client.expectOk(ACTIVITY, { id: localId })).server.activity;
    expect(all.map(({ target }: { target: string }) => target)).toEqual([NOTES_URI, 'missing', 'echo']);
    expect(all[2]).toMatchObject({
      via: 'try',
      workspace: null,
      method: 'tools/call',
      ok: true,
      params: { name: 'echo', arguments: { text: 'hi' } },
      result: { content: [{ type: 'text', text: 'stdio: hi' }] },
      error: null,
    });
    expect(all[1]).toMatchObject({ ok: false, result: null, error: 'The server has no tool missing.' });

    const toolCalls = await client.expectOk(ACTIVITY, { id: localId, method: 'tools/call' });
    expect(toolCalls.server.activity).toHaveLength(2);
    const failed = await client.expectOk(ACTIVITY, { id: localId, ok: false });
    expect(failed.server.activity.map(({ target }: { target: string }) => target)).toEqual(['missing']);
    const newest = await client.expectOk(ACTIVITY, { id: localId, limit: 1 });
    expect(newest.server.activity.map(({ target }: { target: string }) => target)).toEqual([NOTES_URI]);
  });

  it('refuses a method it does not record', async () => {
    const refused = await client.expectError(ACTIVITY, { id: localId, method: 'tools/list' });
    expect(refused.code).toBe(ErrorCode.BadUserInput);
  });

  it('clears it, answering how many entries there were', async () => {
    await client.expectOk(CALL_TOOL, { id: localId, name: 'echo', arguments: { text: 'again' } });
    const { clearServerActivity } = await client.expectOk(CLEAR, { id: localId });
    expect(clearServerActivity).toBeGreaterThan(0);
    expect((await client.expectOk(ACTIVITY, { id: localId })).server.activity).toEqual([]);
  });

  it('refuses to clear a server that does not exist', async () => {
    const refused = await client.expectError(CLEAR, { id: MISSING_ID });
    expect(refused.code).toBe(ErrorCode.NotFound);
  });
});
