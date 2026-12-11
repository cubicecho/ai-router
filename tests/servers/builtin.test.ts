import { ErrorCode } from '@cubicecho/server-kit/graphql';
import { eq } from 'drizzle-orm';
import { AgentTool } from '../../server/agent-tools/vocabulary.ts';
import { AGENTS_SERVER_NAME } from '../../server/consts.ts';
import { servers } from '../../server/db/tables/servers.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { ensureAgentsServer } from '../../server/servers/builtin.ts';
import { ServerKind, ServerState } from '../../server/servers/vocabulary.ts';
import { createClient, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';

/** What every refused write of the built-in server starts with. */
const REFUSED = `The built-in ${AGENTS_SERVER_NAME} server can't`;

describe('the built-in agents server over GraphQL', () => {
  const box = createTestBox();
  let db: TestDb;
  let client: TestClient;
  let builtinId: string;

  beforeAll(async () => {
    db = await createTestDb();
    client = createClient(db, box);
  });
  afterAll(() => closeTestDb(db));
  beforeEach(async () => {
    await resetTestDb(db);
    await ensureAgentsServer(db);
    const [row] = await db.select({ id: servers.id }).from(servers).where(eq(servers.kind, ServerKind.Builtin));
    builtinId = row?.id ?? '';
  });

  /**
   * Reads the built-in server's row as stored.
   *
   * @returns Its name, kind and url.
   */
  async function stored() {
    const [row] = await db
      .select({ name: servers.name, kind: servers.kind, url: servers.url })
      .from(servers)
      .where(eq(servers.id, builtinId));
    return row;
  }

  it('is read like any server, always running, with no pid', async () => {
    const { server } = await client.expectOk(
      'query ($id: UUID!) { server(where: { id: { eq: $id } }) { id name kind url command envNames headerNames runtime { state pid toolCount handles } } }',
      { id: builtinId },
    );
    expect(server).toEqual({
      id: builtinId,
      name: AGENTS_SERVER_NAME,
      kind: ServerKind.Builtin,
      url: null,
      command: null,
      envNames: [],
      headerNames: [],
      runtime: { state: ServerState.Running, pid: null, toolCount: 2, handles: 0 },
    });
    // Read without its kind selected, it is still the built-in server's runtime.
    const { servers: listed } = await client.expectOk('{ servers { runtime { state } } }');
    expect(listed).toEqual([{ runtime: { state: ServerState.Running } }]);
  });

  it('can be neither renamed, turned into another kind, nor deleted', async () => {
    const renamed = await client.expectError(
      'mutation ($id: UUID!) { updateServer(where: { id: { eq: $id } }, set: { name: "mine" }) { id } }',
      { id: builtinId },
    );
    const moved = await client.expectError(
      'mutation { updateServers(where: { kind: { eq: builtin } }, set: { kind: url, url: "http://127.0.0.1:1/mcp" }) { id } }',
    );
    const deleted = await client.expectError(
      'mutation ($id: UUID!) { deleteServer(where: { id: { eq: $id } }) { id } }',
      {
        id: builtinId,
      },
    );
    for (const refused of [renamed, moved, deleted]) {
      expect(refused.code).toBe(ErrorCode.BadUserInput);
      expect(refused.message).toContain(REFUSED);
    }
    expect(await stored()).toEqual({ name: AGENTS_SERVER_NAME, kind: ServerKind.Builtin, url: null });
  });

  it('is never made twice, nor by turning another server into one', async () => {
    const made = await client.expectError(
      'mutation { createServer(values: { name: "second", kind: builtin }) { id } }',
    );
    expect(made.message).toContain(REFUSED);
    const { createServer } = await client.expectOk(
      'mutation { createServer(values: { name: "remote", kind: url, url: "http://127.0.0.1:1/mcp" }) { id } }',
    );
    const turned = await client.expectError(
      'mutation ($id: UUID!) { updateServer(where: { id: { eq: $id } }, set: { kind: builtin, url: null }) { id } }',
      { id: createServer.id },
    );
    expect(turned.message).toContain(REFUSED);
    const kinds = await db.select({ kind: servers.kind }).from(servers);
    expect(kinds.map(({ kind }) => kind).sort()).toEqual([ServerKind.Builtin, ServerKind.Url]);
  });

  it('takes no env or headers, no restart and no try', async () => {
    const refusals = await Promise.all([
      client.expectError('mutation ($id: UUID!) { setServerEnv(id: $id, env: [{ name: "A", value: "1" }]) { id } }', {
        id: builtinId,
      }),
      client.expectError(
        'mutation ($id: UUID!) { setServerHeaders(id: $id, headers: [{ name: "A", value: "1" }]) { id } }',
        { id: builtinId },
      ),
      client.expectError('mutation ($id: UUID!) { restartServer(id: $id) { state } }', { id: builtinId }),
      client.expectError('query ($id: UUID!) { serverCapabilities(id: $id) { error } }', { id: builtinId }),
      client.expectError('mutation ($id: UUID!) { callServerTool(id: $id, name: "list_agents") { error } }', {
        id: builtinId,
      }),
    ]);
    for (const refused of refusals) {
      expect(refused.code).toBe(ErrorCode.BadUserInput);
      expect(refused.message).toContain(REFUSED);
    }
  });

  it('tests as its two tools', async () => {
    const { testServer } = await client.expectOk(
      'mutation ($id: ID!) { testServer(id: $id) { ok error tools { name } } }',
      {
        id: builtinId,
      },
    );
    expect(testServer).toEqual({ ok: true, error: null, tools: [{ name: AgentTool.List }, { name: AgentTool.Run }] });
  });

  it('is off in every workspace until switched on, then off again', async () => {
    const [workspace] = await db.insert(workspaces).values({ slug: 'boss', name: 'Boss' }).returning();
    const workspaceId = workspace?.id ?? '';
    expect(await db.select().from(workspaceServers)).toEqual([]);
    await client.expectOk(
      'mutation ($v: CreateWorkspaceServerInput!) { createWorkspaceServer(values: $v) { serverId } }',
      { v: { workspaceId, serverId: builtinId } },
    );
    expect(
      await db
        .select({ workspaceId: workspaceServers.workspaceId, serverId: workspaceServers.serverId })
        .from(workspaceServers),
    ).toEqual([{ workspaceId, serverId: builtinId }]);
    await client.expectOk(
      'mutation ($id: UUID!) { deleteWorkspaceServers(where: { serverId: { eq: $id } }) { serverId } }',
      { id: builtinId },
    );
    expect(await db.select().from(workspaceServers)).toEqual([]);
    expect(await stored()).toMatchObject({ kind: ServerKind.Builtin });
  });

  it('turns on and off like any server, and reads stopped while off', async () => {
    const off = await client.expectOk(
      'mutation ($id: UUID!) { updateServer(where: { id: { eq: $id } }, set: { enabled: false }) { id enabled runtime { state } } }',
      { id: builtinId },
    );
    expect(off.updateServer).toEqual({ id: builtinId, enabled: false, runtime: { state: ServerState.Stopped } });
    const on = await client.expectOk(
      'mutation ($id: UUID!) { updateServer(where: { id: { eq: $id } }, set: { enabled: true }) { id enabled runtime { state } } }',
      { id: builtinId },
    );
    expect(on.updateServer).toEqual({ id: builtinId, enabled: true, runtime: { state: ServerState.Running } });
    const mixed = await client.expectError(
      'mutation ($id: UUID!) { updateServer(where: { id: { eq: $id } }, set: { enabled: false, name: "mine" }) { id } }',
      { id: builtinId },
    );
    expect(mixed.message).toContain(REFUSED);
  });
});
