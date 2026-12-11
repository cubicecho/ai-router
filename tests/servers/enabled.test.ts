import path from 'node:path';
import { ErrorCode } from '@cubicecho/server-kit/graphql';
import { servers } from '../../server/db/tables/servers.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { ServerIsolation, ServerState } from '../../server/servers/vocabulary.ts';
import { createWorkspaceTools, type WorkspaceTools } from '../../server/tools/workspace-tools.ts';
import { createClient, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, type TestDb } from '../helpers.ts';

const STDIO_FIXTURE = path.join(import.meta.dirname, '../fixtures/stdio-server.ts');
const COUNTER_FIXTURE = path.join(import.meta.dirname, '../fixtures/counter-server.ts');

const TURN = `
  mutation ($id: UUID!, $enabled: Boolean!) {
    updateServer(where: { id: { eq: $id } }, set: { enabled: $enabled }) {
      id
      enabled
      runtime { state pid handles }
    }
  }
`;
const RUNTIME = 'query ($id: UUID!) { server(where: { id: { eq: $id } }) { id runtime { state pid handles } } }';
const RESTART = 'mutation ($id: UUID!) { restartServer(id: $id) { state } }';
const CAPABILITIES = 'query ($id: UUID!) { serverCapabilities(id: $id) { error } }';
const CALL_TOOL = `
  mutation ($id: UUID!, $name: String!, $arguments: JSON) {
    callServerTool(id: $id, name: $name, arguments: $arguments) { error }
  }
`;

/**
 * Whether a process is still running.
 *
 * @param pid - Its pid.
 * @returns True while it runs.
 */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('a server turned off and on', () => {
  const box = createTestBox();
  let db: TestDb;
  let tools: WorkspaceTools;
  let client: TestClient;
  let workspaceId: string;
  let localId: string;
  let counterId: string;

  beforeAll(async () => {
    db = await createTestDb();
    tools = createWorkspaceTools({ db, box });
    client = createClient(db, box, undefined, undefined, tools);
    const [workspace] = await db.insert(workspaces).values({ slug: 'alpha', name: 'Alpha' }).returning();
    const [local, counter] = await db
      .insert(servers)
      .values([
        { name: 'local', kind: 'command', command: process.execPath, args: [STDIO_FIXTURE] },
        {
          name: 'counter',
          kind: 'command',
          command: process.execPath,
          args: [COUNTER_FIXTURE],
          isolation: ServerIsolation.Handle,
        },
      ])
      .returning();
    if (workspace === undefined || local === undefined || counter === undefined) {
      throw new Error('The fixtures were not inserted.');
    }
    workspaceId = workspace.id;
    localId = local.id;
    counterId = counter.id;
    await db.insert(workspaceServers).values([
      { workspaceId, serverId: localId },
      { workspaceId, serverId: counterId },
    ]);
  });
  afterAll(async () => {
    await tools.close();
    await closeTestDb(db);
  });

  it('is on when made', async () => {
    const [row] = await db
      .insert(servers)
      .values({ name: 'fresh', kind: 'url', url: 'http://127.0.0.1:1' })
      .returning();
    expect(row?.enabled).toBe(true);
  });

  it('closes its instance when turned off, leaves it out of the workspace, and offers it again once on', async () => {
    const signal = new AbortController().signal;
    const before = await tools.open(workspaceId);
    expect((await before.callTool('local__echo', { text: 'hi' }, signal)).isError).toBeFalsy();
    const { server: running } = await client.expectOk(RUNTIME, { id: localId });
    expect(running.runtime.state).toBe(ServerState.Running);
    const pid: number = running.runtime.pid;

    const { updateServer: off } = await client.expectOk(TURN, { id: localId, enabled: false });
    expect(off).toEqual({
      id: localId,
      enabled: false,
      runtime: { state: ServerState.Stopped, pid: null, handles: 0 },
    });
    await expect.poll(() => isRunning(pid)).toBe(false);
    const offered = await tools.open(workspaceId);
    expect(offered.listTools().some(({ name }) => name.startsWith('local__'))).toBe(false);
    expect((await offered.callTool('local__echo', { text: 'hi' }, signal)).isError).toBe(true);
    const { server: stopped } = await client.expectOk(RUNTIME, { id: localId });
    expect(stopped.runtime.state).toBe(ServerState.Stopped);

    await client.expectOk(TURN, { id: localId, enabled: true });
    const again = await tools.open(workspaceId);
    expect(again.listTools().map(({ name }) => name)).toContain('local__echo');
    expect((await again.callTool('local__echo', { text: 'back' }, signal)).isError).toBeFalsy();
  });

  it('closes its session handles when turned off', async () => {
    const signal = new AbortController().signal;
    const offer = await tools.open(workspaceId);
    expect((await offer.callTool('counter__open_session', {}, signal)).isError).toBeFalsy();
    const { server: open } = await client.expectOk(RUNTIME, { id: counterId });
    expect(open.runtime.handles).toBe(1);

    const { updateServer: off } = await client.expectOk(TURN, { id: counterId, enabled: false });
    expect(off.runtime.handles).toBe(0);
    const offered = await tools.open(workspaceId);
    expect(offered.listTools().some(({ name }) => name.startsWith('counter__'))).toBe(false);
    await client.expectOk(TURN, { id: counterId, enabled: true });
  });

  it('refuses Restart and every try while off, saying it is off', async () => {
    await client.expectOk(TURN, { id: localId, enabled: false });
    try {
      const refusals = [
        await client.expectError(RESTART, { id: localId }),
        await client.expectError(CAPABILITIES, { id: localId }),
        await client.expectError(CALL_TOOL, { id: localId, name: 'echo', arguments: { text: 'hi' } }),
      ];
      for (const refused of refusals) {
        expect(refused).toEqual({ message: 'local is turned off. Turn it on first.', code: ErrorCode.Conflict });
      }
    } finally {
      await client.expectOk(TURN, { id: localId, enabled: true });
    }
    const { restartServer } = await client.expectOk(RESTART, { id: localId });
    expect(restartServer.state).toBe(ServerState.Stopped);
  });
});
