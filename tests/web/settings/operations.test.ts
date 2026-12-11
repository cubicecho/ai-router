import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { Kind, parse, print, validate } from 'graphql';
import { createApp } from '../../../server/app.ts';
import { schemaOf } from '../../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, resetTestDb, type TestDb } from '../../helpers.ts';

// The settings pages' own operations, sent as the UI sends them: over HTTP, under the server's operation limits.

const FILES = [
  'web/app/app.graphql',
  'web/providers/providers.graphql',
  'web/pools/pools.graphql',
  'web/servers/servers.graphql',
  'web/machines/machines.graphql',
  'web/shell/status.graphql',
  'web/workspaces/settings/workspace-settings.graphql',
];
const SOURCE = FILES.map((file) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8')).join('\n');
const DOCUMENT = parse(SOURCE);

/**
 * One operation as the UI's typed document sends it: the operation and every fragment it spreads, nested ones too.
 *
 * @param name - The operation's name.
 * @returns Its source.
 */
function sourceOf(name: string): string {
  const operation = DOCUMENT.definitions.find(
    (definition) => definition.kind === Kind.OPERATION_DEFINITION && definition.name?.value === name,
  );
  if (operation === undefined) {
    throw new Error(`No operation ${name}.`);
  }
  const parts = [print(operation)];
  const fragments = DOCUMENT.definitions.flatMap((definition) =>
    definition.kind === Kind.FRAGMENT_DEFINITION ? [{ name: definition.name.value, text: print(definition) }] : [],
  );
  // A fragment may spread another, so the set grows until nothing more is spread.
  let added = true;
  while (added) {
    const spread = parts.join('\n');
    const missing = fragments.filter(({ name, text }) => spread.includes(`...${name}`) && !parts.includes(text));
    parts.push(...missing.map(({ text }) => text));
    added = missing.length > 0;
  }
  return parts.join('\n');
}

describe('the settings pages’ operations', () => {
  const box = createTestBox();
  let db: TestDb;
  let server: Server;
  let endpoint: string;

  /**
   * Runs one of the operations by name.
   *
   * @param operationName - Its name in the .graphql files.
   * @param variables - Its variables.
   * @returns Its data; throws its first error.
   */
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields its operation asked for
  async function run(operationName: string, variables: Record<string, unknown> = {}): Promise<any> {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: sourceOf(operationName), variables }),
    });
    const result = (await response.json()) as { data?: unknown; errors?: { message: string }[] };
    const [first] = result.errors ?? [];
    if (first !== undefined) {
      throw new Error(`${operationName}: ${first.message}`);
    }
    return result.data;
  }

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
  beforeEach(() => resetTestDb(db));

  it('are valid against the schema', () => {
    expect(validate(schemaOf(db), DOCUMENT)).toEqual([]);
  });

  it('read every list within the cost cap', async () => {
    await expect(run('Providers')).resolves.toEqual({ providers: [] });
    await expect(run('Servers')).resolves.toEqual({ servers: [] });
    await expect(run('Pools')).resolves.toEqual({ pools: [] });
    await expect(run('Machines')).resolves.toEqual({ machines: [], runs: [] });
    await expect(run('WorkspaceSettings', { slug: 'none' })).resolves.toMatchObject({ workspace: null });
  });

  it('save a provider, set and clear its key', async () => {
    const { createProvider } = await run('CreateProvider', { values: { name: 'ollama', baseUrl: 'http://o/v1' } });
    const { setProviderApiKey } = await run('SetProviderApiKey', { id: createProvider.id, apiKey: 'sk-1' });
    expect(setProviderApiKey.hasApiKey).toBe(true);
    const { setProviderApiKey: cleared } = await run('SetProviderApiKey', { id: createProvider.id, apiKey: null });
    expect(cleared.hasApiKey).toBe(false);
  });

  it('save a pool over a provider, read its load, and delete it', async () => {
    const { createProvider } = await run('CreateProvider', { values: { name: 'ollama', baseUrl: 'http://o/v1' } });
    const saved = {
      id: null,
      name: 'fast',
      strategy: 'round_robin',
      affinity: 'sticky',
      maxLoadFactor: 1.5,
      enabled: true,
      targets: [{ providerId: createProvider.id, model: 'qwen3' }],
    };
    const { savePool } = await run('SavePool', saved);
    expect(savePool).toMatchObject({
      name: 'fast',
      strategy: 'round_robin',
      targets: [{ model: 'qwen3', position: 0 }],
    });
    const { poolLoad } = await run('PoolLoad', { name: 'fast' });
    expect(poolLoad).toEqual([
      expect.objectContaining({ providerName: 'ollama', model: 'qwen3', inFlight: 0, lastOutcome: null }),
    ]);
    await run('DeletePool', { id: savePool.id });
    await expect(run('Pools')).resolves.toEqual({ pools: [] });
  });

  it('switch a server from a URL to a command, and replace its environment', async () => {
    const { createServer } = await run('CreateServer', {
      values: { name: 'gh', kind: 'url', url: 'https://mcp.example.com/mcp', command: null, args: [] },
    });
    const { updateServer } = await run('UpdateServer', {
      id: createServer.id,
      set: { name: 'gh', kind: 'command', url: null, command: 'npx', args: ['-y', 'pkg'] },
    });
    expect(updateServer).toMatchObject({ kind: 'command', url: null, command: 'npx', args: ['-y', 'pkg'] });
    const { setServerEnv } = await run('SetServerEnv', { id: createServer.id, env: [{ name: 'TOKEN', value: 'x' }] });
    expect(setServerEnv.envNames).toEqual(['TOKEN']);
  });

  it('set up a workspace: servers and runners', async () => {
    const { createWorkspace: workspace } = await run('CreateWorkspace', { values: { name: 'Work', slug: 'work' } });
    await run('CreateProvider', { values: { name: 'ollama', baseUrl: 'http://o/v1' } });
    const { createServer } = await run('CreateServer', { values: { name: 'gh', kind: 'command', command: 'npx' } });
    await run('AddWorkspaceServer', { workspaceId: workspace.id, serverId: createServer.id });

    const opus = { harness: 'claude', model: 'opus' };
    const qwen = { harness: 'agent-core', model: 'ollama/qwen3' };
    await run('SetWorkspaceRunners', { workspace: 'work', runners: [opus, qwen] });
    const { workspace: first } = await run('WorkspaceSettings', { slug: 'work' });
    await run('SetWorkspaceRunners', { workspace: 'work', runners: [opus, qwen] });

    let { workspace: read } = await run('WorkspaceSettings', { slug: 'work' });
    expect(read.servers).toEqual([{ id: createServer.id }]);
    expect(read.runners.map((row: { name: string }) => row.name)).toEqual(['opus', 'qwen3']);
    expect(read.runners.map((row: { id: string }) => row.id)).toEqual(
      first.runners.map((row: { id: string }) => row.id),
    );

    await run('RemoveWorkspaceServer', { workspaceId: workspace.id, serverId: createServer.id });
    ({ workspace: read } = await run('WorkspaceSettings', { slug: 'work' }));
    expect(read.servers).toEqual([]);

    await run('DeleteWorkspace', { id: workspace.id });
    ({ workspace: read } = await run('WorkspaceSettings', { slug: 'work' }));
    expect(read).toBeNull();
  });
});
