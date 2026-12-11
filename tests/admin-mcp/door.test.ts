import { BOTH_ERAS, type Client } from '@cubicecho/mcp-host/testing';
import { mcpProblems } from '@cubicecho/server-kit/testing';
import { ADMIN_MCP_PATH } from '../../server/admin-mcp/door.ts';
import { ServerKind } from '../../server/servers/vocabulary.ts';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import { seedWorkspace, startTestApp, type TestApp } from '../tasks/fixtures.ts';

// `/admin/mcp` in the running app: the curated tools, on both eras, and no sealed value in anything it answers.

/** What every tool list must offer, by MCP name. */
const CURATED = [
  'clear_server_activity',
  'create_provider',
  'create_server',
  'create_workspace',
  'create_workspace_server',
  'delete_server',
  'delete_workspace',
  'delete_workspace_server',
  'machines',
  'pool_load',
  'pools',
  'providers',
  'restart_server',
  'runs',
  'save_pool',
  'server_activity',
  'servers',
  'set_provider_api_key',
  'set_provider_headers',
  'set_server_env',
  'set_server_headers',
  'set_workspace_runners',
  'set_workspace_server_env',
  'set_workspace_server_headers',
  'set_workspace_server_overrides',
  'tasks',
  'test_provider',
  'test_server',
  'update_provider',
  'update_server',
  'update_workspace',
  'usage_report',
  'workers',
  'workspaces',
];

/** The secret values the writes are given, none of which may come back. */
const SECRETS = ['sk-admin-secret', 'env-admin-secret', 'header-admin-secret'];

/** Names that would give a sealed column away. */
const SEALED_NAMES = /apiKeySealed|envSealed|headersSealed|sealingKey|_sealed/;

/** A tool's answer, as the envelope's text. */
interface Answer {
  isError: boolean;
  text: string;
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields its own tool returns
  data: any;
}

/**
 * Calls a tool and reads its envelope.
 *
 * @param client - The connected client.
 * @param name - The tool.
 * @param args - Its arguments.
 * @returns Whether it failed, the raw text, and `data`.
 */
async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<Answer> {
  const result = await client.callTool({ name, arguments: args });
  const [first] = 'content' in result ? result.content : [];
  const text = first?.type === 'text' ? first.text : '';
  return { isError: result.isError === true, text, data: JSON.parse(text).data };
}

let db: TestDb;
let app: TestApp;

beforeAll(async () => {
  db = await createTestDb();
  app = await startTestApp(db);
});
afterAll(async () => {
  await app.close();
  await closeTestDb(db);
});

describe.each(BOTH_ERAS)('/admin/mcp, %s era', (_era, connect) => {
  let client: Client;

  beforeEach(async () => {
    await resetTestDb(db);
    client = await connect({ fetch: (request) => fetch(request) }, { url: `${app.base}${ADMIN_MCP_PATH}` });
  });
  afterEach(() => client.close());

  it('lists the curated tools, inside the size budgets', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(CURATED);
    expect(mcpProblems(tools)).toEqual([]);
  });

  it('reads the workspaces with their runners and servers', async () => {
    const { workspaceId } = await seedWorkspace(db, 'home');
    const answer = await call(client, 'workspaces');
    expect(answer.isError).toBe(false);
    expect(answer.data.workspaces).toEqual([
      expect.objectContaining({
        id: workspaceId,
        slug: 'home',
        servers: [],
        runners: [expect.objectContaining({ name: 'model-1' })],
      }),
    ]);
  });

  it('creates a server and links it to a workspace', async () => {
    const { workspaceId } = await seedWorkspace(db, 'home');
    const created = await call(client, 'create_server', {
      values: { name: 'notes', kind: ServerKind.Url, url: 'http://127.0.0.1:1/mcp' },
    });
    expect(created.isError).toBe(false);
    const serverId = created.data.createServer.id;
    const linked = await call(client, 'create_workspace_server', { values: { workspaceId, serverId } });
    expect(linked.isError).toBe(false);
    const listed = await call(client, 'servers');
    expect(listed.data.servers).toEqual([
      expect.objectContaining({
        id: serverId,
        name: 'notes',
        runtime: expect.objectContaining({ state: 'stopped' }),
        workspaces: [expect.objectContaining({ slug: 'home' })],
      }),
    ]);
    expect(listed.data.servers[0]).not.toHaveProperty('activity');
    const activity = await call(client, 'server_activity', { id: serverId });
    expect(activity.data.servers).toEqual([expect.objectContaining({ id: serverId, activity: [] })]);
    const off = await call(client, 'update_server', { where: { id: { eq: serverId } }, set: { enabled: false } });
    expect(off.data.updateServer).toEqual(expect.objectContaining({ id: serverId, enabled: false }));
  });

  it('saves a pool, and reads it with its targets and their load', async () => {
    const provider = await call(client, 'create_provider', {
      values: { name: 'lab', baseUrl: 'http://127.0.0.1:1/v1' },
    });
    const providerId = provider.data.createProvider.id;
    const saved = await call(client, 'save_pool', {
      name: 'fast',
      strategy: 'round_robin',
      affinity: 'none',
      enabled: true,
      targets: [{ providerId, model: 'qwen3' }],
    });
    expect(saved.isError).toBe(false);
    const listed = await call(client, 'pools');
    expect(listed.data.pools).toEqual([
      expect.objectContaining({
        name: 'fast',
        strategy: 'round_robin',
        targets: [expect.objectContaining({ providerId, model: 'qwen3', position: 0 })],
      }),
    ]);
    const load = await call(client, 'pool_load', { name: 'fast' });
    expect(load.data.poolLoad).toEqual([expect.objectContaining({ providerName: 'lab', inFlight: 0 })]);
  });

  it('writes secrets and never answers with them', async () => {
    const [apiKey, envValue, headerValue] = SECRETS;
    const provider = await call(client, 'create_provider', {
      values: { name: 'openai', baseUrl: 'http://127.0.0.1:1/v1' },
    });
    const providerId = provider.data.createProvider.id;
    const server = await call(client, 'create_server', {
      values: { name: 'notes', kind: ServerKind.Command, command: 'true' },
    });
    const serverId = server.data.createServer.id;
    const answers = [
      provider,
      server,
      await call(client, 'set_provider_api_key', { id: providerId, apiKey }),
      await call(client, 'set_provider_headers', { id: providerId, headers: [{ name: 'x-key', value: headerValue }] }),
      await call(client, 'set_server_env', { id: serverId, env: [{ name: 'TOKEN', value: envValue }] }),
      await call(client, 'set_server_headers', { id: serverId, headers: [{ name: 'x-key', value: headerValue }] }),
      await call(client, 'providers'),
      await call(client, 'servers'),
    ];
    expect(answers.filter((answer) => answer.isError)).toEqual([]);
    expect(answers.at(-2)?.data.providers).toEqual([
      expect.objectContaining({ hasApiKey: true, headerNames: ['x-key'] }),
    ]);
    expect(answers.at(-1)?.data.servers).toEqual([
      expect.objectContaining({ envNames: ['TOKEN'], headerNames: ['x-key'] }),
    ]);
    const { tools } = await client.listTools();
    const everything = [JSON.stringify(tools), ...answers.map((answer) => answer.text)].join('\n');
    for (const secret of SECRETS) {
      expect(everything).not.toContain(secret);
    }
    expect(everything).not.toMatch(SEALED_NAMES);
  });
});
