import { ErrorCode } from '@cubicecho/server-kit/graphql';
import { eq } from 'drizzle-orm';
import { printType } from 'graphql';
import { servers } from '../../server/db/tables/servers.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { objectType } from '../../server/graphql/object-type.ts';
import { ensureAgentsServer } from '../../server/servers/builtin.ts';
import { ServerKind } from '../../server/servers/vocabulary.ts';
import { createClient, schemaOf, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';

const SETUP = `
  mutation {
    createWorkspace(values: { slug: "alpha", name: "Alpha" }) { id }
    createServer(values: { name: "local", kind: command, command: "node" }) { id }
  }
`;
const LINK = `
  mutation ($workspaceId: UUID!, $serverId: UUID!) {
    createWorkspaceServer(values: { workspaceId: $workspaceId, serverId: $serverId }) { serverId }
  }
`;
const SET_ENV = `
  mutation ($workspaceId: UUID!, $serverId: UUID!, $env: [SecretEntryInput!]!) {
    setWorkspaceServerEnv(workspaceId: $workspaceId, serverId: $serverId, env: $env) { envNames headerNames }
  }
`;
const SET_HEADERS = `
  mutation ($workspaceId: UUID!, $serverId: UUID!, $headers: [SecretEntryInput!]!) {
    setWorkspaceServerHeaders(workspaceId: $workspaceId, serverId: $serverId, headers: $headers) { headerNames }
  }
`;
const SET_OVERRIDES = `
  mutation ($workspaceId: UUID!, $serverId: UUID!, $args: [String!], $url: String) {
    setWorkspaceServerOverrides(workspaceId: $workspaceId, serverId: $serverId, args: $args, url: $url) { args url }
  }
`;
const READ_LINKS = '{ workspaceServers { workspaceId serverId envNames headerNames args url } }';

describe('a workspace’s overrides of a server, over GraphQL', () => {
  const box = createTestBox();
  let db: TestDb;
  let client: TestClient;
  let link: { workspaceId: string; serverId: string };

  beforeAll(async () => {
    db = await createTestDb();
    client = createClient(db, box);
  });
  afterAll(() => closeTestDb(db));
  beforeEach(async () => {
    await resetTestDb(db);
    const { createWorkspace, createServer } = await client.expectOk(SETUP);
    link = { workspaceId: createWorkspace.id, serverId: createServer.id };
    await client.expectOk(LINK, link);
  });

  it('seals the env it is given and serves only the names', async () => {
    const { setWorkspaceServerEnv } = await client.expectOk(SET_ENV, {
      ...link,
      env: [{ name: 'TOKEN', value: 'alpha-secret' }],
    });
    const [row] = await db.select().from(workspaceServers);
    expect(setWorkspaceServerEnv).toEqual({ envNames: ['TOKEN'], headerNames: [] });
    expect(JSON.stringify(row?.envSealed)).not.toContain('alpha-secret');
    expect(box.open(row?.envSealed.TOKEN ?? '')).toBe('alpha-secret');
  });

  it('keeps a stored value it is asked to keep, and drops a name left out', async () => {
    await client.expectOk(SET_HEADERS, {
      ...link,
      headers: [
        { name: 'x-a', value: 'a' },
        { name: 'x-b', value: 'b' },
      ],
    });
    const [before] = await db.select().from(workspaceServers);
    const { setWorkspaceServerHeaders } = await client.expectOk(SET_HEADERS, {
      ...link,
      headers: [{ name: 'x-a', keep: true }],
    });
    const [after] = await db.select().from(workspaceServers);
    expect(setWorkspaceServerHeaders.headerNames).toEqual(['x-a']);
    expect(after?.headersSealed).toEqual({ 'x-a': before?.headersSealed['x-a'] });
  });

  it('sets and clears the args and url, and reads them back with the names', async () => {
    const { setWorkspaceServerOverrides } = await client.expectOk(SET_OVERRIDES, {
      ...link,
      args: ['--alpha'],
      url: ' https://alpha.example.com/mcp ',
    });
    expect(setWorkspaceServerOverrides).toEqual({ args: ['--alpha'], url: 'https://alpha.example.com/mcp' });
    await client.expectOk(SET_ENV, { ...link, env: [{ name: 'TOKEN', value: 'x' }] });
    const { workspaceServers: listed } = await client.expectOk(READ_LINKS);
    expect(listed).toEqual([
      { ...link, envNames: ['TOKEN'], headerNames: [], args: ['--alpha'], url: 'https://alpha.example.com/mcp' },
    ]);
    const cleared = await client.expectOk(SET_OVERRIDES, { ...link, args: null, url: null });
    expect(cleared.setWorkspaceServerOverrides).toEqual({ args: null, url: null });
  });

  it('refuses overrides of the built-in agents server', async () => {
    await ensureAgentsServer(db);
    const [agents] = await db.select({ id: servers.id }).from(servers).where(eq(servers.kind, ServerKind.Builtin));
    if (agents === undefined) {
      throw new Error('The built-in server was not made.');
    }
    const builtinLink = { workspaceId: link.workspaceId, serverId: agents.id };
    await client.expectOk(LINK, builtinLink);
    const env = await client.expectError(SET_ENV, { ...builtinLink, env: [{ name: 'TOKEN', value: 'x' }] });
    const plain = await client.expectError(SET_OVERRIDES, { ...builtinLink, args: ['x'] });
    expect(env.code).toBe(ErrorCode.BadUserInput);
    expect(plain.code).toBe(ErrorCode.BadUserInput);
  });

  it('refuses a url that is not http or https', async () => {
    const refused = await client.expectError(SET_OVERRIDES, { ...link, url: 'ftp://alpha.example.com' });
    expect(refused.code).toBe(ErrorCode.BadUserInput);
  });

  it('answers not found for a server the workspace does not use', async () => {
    await db.delete(workspaceServers);
    const refused = await client.expectError(SET_ENV, { ...link, env: [{ name: 'TOKEN', value: 'x' }] });
    const plain = await client.expectError(SET_OVERRIDES, { ...link, args: ['x'] });
    expect(refused.code).toBe(ErrorCode.NotFound);
    expect(plain.code).toBe(ErrorCode.NotFound);
  });

  it('serves no sealed column of a link, on its type or its inputs', () => {
    const schema = schemaOf(db);
    const types = ['WorkspaceServer', 'CreateWorkspaceServerInput', 'UpdateWorkspaceServerInput'].map((name) =>
      schema.getType(name),
    );
    expect(types).not.toContain(undefined);
    const printed = types.flatMap((type) => (type === undefined ? [] : [printType(type)]));
    expect(printed.join('\n')).not.toMatch(/envSealed|headersSealed|_sealed/);
    expect(Object.keys(objectType(schema, 'WorkspaceServer').getFields())).toEqual(
      expect.arrayContaining(['envNames', 'headerNames', 'args', 'url']),
    );
  });
});
