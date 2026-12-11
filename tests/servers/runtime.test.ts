import path from 'node:path';
import { assertEnumType } from 'graphql';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { ServerState } from '../../server/servers/vocabulary.ts';
import { createWorkspaceTools, type WorkspaceTools } from '../../server/tools/workspace-tools.ts';
import { createClient, schemaOf, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, type TestDb } from '../helpers.ts';

const STDIO_FIXTURE = path.join(import.meta.dirname, '../fixtures/stdio-server.ts');

const CREATE_COMMAND_SERVER = `
  mutation ($command: String!, $args: JSON!) {
    createServer(values: { name: "local", kind: command, command: $command, args: $args }) { id }
  }
`;
const RUNTIME_FIELDS = 'state pid startedAt lastError toolCount callCount lastCallAt';
const SERVERS = `query { servers { id runtime { ${RUNTIME_FIELDS} } } }`;
const RESTART_SERVER = `mutation ($id: UUID!) { restartServer(id: $id) { ${RUNTIME_FIELDS} } }`;

describe('Server.runtime and restartServer', () => {
  const box = createTestBox();
  let db: TestDb;
  let tools: WorkspaceTools;
  let client: TestClient;

  beforeAll(async () => {
    db = await createTestDb();
    tools = createWorkspaceTools({ db, box });
    client = createClient(db, box, undefined, undefined, tools.runtimes);
  });
  afterAll(async () => {
    await tools.close();
    await closeTestDb(db);
  });

  it("serves the pool's runtime, and restarts the server", async () => {
    const { createServer } = await client.expectOk(CREATE_COMMAND_SERVER, {
      command: process.execPath,
      args: [STDIO_FIXTURE],
    });
    const [workspace] = await db.insert(workspaces).values({ slug: 'alpha', name: 'Alpha' }).returning();
    if (workspace === undefined) {
      throw new Error('The workspace was not inserted.');
    }
    await db.insert(workspaceServers).values({ workspaceId: workspace.id, serverId: createServer.id });

    const before = await client.expectOk(SERVERS);
    expect(before.servers).toEqual([
      {
        id: createServer.id,
        runtime: {
          state: ServerState.Stopped,
          pid: null,
          startedAt: null,
          lastError: null,
          toolCount: 0,
          callCount: 0,
          lastCallAt: null,
        },
      },
    ]);

    const offer = await tools.open(workspace.id);
    await offer.callTool('local__echo', { text: 'hi' }, new AbortController().signal);
    const after = await client.expectOk(SERVERS);
    expect(after.servers[0].runtime).toMatchObject({ state: ServerState.Running, toolCount: 4, callCount: 1 });
    expect(after.servers[0].runtime.pid).toEqual(expect.any(Number));
    expect(after.servers[0].runtime.startedAt).not.toBeNull();

    const { restartServer } = await client.expectOk(RESTART_SERVER, { id: createServer.id });
    expect(restartServer).toMatchObject({ state: ServerState.Stopped, pid: null, startedAt: null, callCount: 1 });
  });

  it('refuses to restart a server that does not exist', async () => {
    const refused = await client.expectError(RESTART_SERVER, { id: '01900000-0000-7000-8000-000000000000' });
    expect(refused.message).toBe('Server not found.');
  });

  it('serves every ServerState word, and no other', () => {
    const type = assertEnumType(schemaOf(db).getType('ServerState'));
    expect(type.getValues().map(({ value }) => value)).toEqual(Object.values(ServerState));
  });
});
