import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { Kind, parse, print, validate } from 'graphql';
import { createApp } from '../../../server/app.ts';
import { schemaOf } from '../../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, resetTestDb, type TestDb } from '../../helpers.ts';

// The settings pages' own operations, sent as the UI sends them: over HTTP, under the server's operation limits.

const FILES = [
  'web/providers/providers.graphql',
  'web/servers/servers.graphql',
  'web/machines/machines.graphql',
  'web/spaces/settings/space-settings.graphql',
];
const SOURCE = FILES.map((file) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8')).join('\n');
const DOCUMENT = parse(SOURCE);

/**
 * One operation as the UI's typed document sends it: the operation and the fragments it spreads.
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
  const text = print(operation);
  const fragments = DOCUMENT.definitions.filter(
    (definition) => definition.kind === Kind.FRAGMENT_DEFINITION && text.includes(`...${definition.name.value}`),
  );
  return [text, ...fragments.map((fragment) => print(fragment))].join('\n');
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
    await expect(run('Machines')).resolves.toEqual({ machines: [], runs: [] });
    await expect(run('SpaceSettings', { slug: 'none' })).resolves.toMatchObject({ space: null });
  });

  it('save a provider, set and clear its key', async () => {
    const { createProvider } = await run('CreateProvider', { values: { name: 'ollama', baseUrl: 'http://o/v1' } });
    const { setProviderApiKey } = await run('SetProviderApiKey', { id: createProvider.id, apiKey: 'sk-1' });
    expect(setProviderApiKey.hasApiKey).toBe(true);
    const { setProviderApiKey: cleared } = await run('SetProviderApiKey', { id: createProvider.id, apiKey: null });
    expect(cleared.hasApiKey).toBe(false);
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

  it('set up a space: a model, servers, and runners with one default', async () => {
    const { createSpace: space } = await run('CreateSpace', { values: { name: 'Work', slug: 'work' } });
    const { createProvider } = await run('CreateProvider', { values: { name: 'ollama', baseUrl: 'http://o/v1' } });
    await run('CreateSpaceModel', { values: { spaceId: space.id, providerId: createProvider.id, model: 'qwen3' } });
    const { createServer } = await run('CreateServer', { values: { name: 'gh', kind: 'command', command: 'npx' } });
    await run('AddSpaceServer', { spaceId: space.id, serverId: createServer.id });

    const runner = (name: string, isDefault: boolean) => ({
      values: { spaceId: space.id, name, harness: 'claude', model: 'opus', isDefault, workerId: null, machineId: null },
    });
    const { createSpaceRunner: first } = await run('CreateSpaceRunner', runner('first', true));
    const { createSpaceRunner: second } = await run('CreateSpaceRunner', runner('second', false));
    await run('ClearDefaultRunner', { spaceId: space.id });
    await run('UpdateSpaceRunner', { id: second.id, set: { isDefault: true } });

    let { space: read } = await run('SpaceSettings', { slug: 'work' });
    expect(read.models).toEqual([expect.objectContaining({ model: 'qwen3', providerId: createProvider.id })]);
    expect(read.servers).toEqual([{ id: createServer.id }]);
    expect(read.runners.map((row: { id: string; isDefault: boolean }) => [row.id, row.isDefault])).toEqual([
      [first.id, false],
      [second.id, true],
    ]);

    await run('RemoveSpaceServer', { spaceId: space.id, serverId: createServer.id });
    ({ space: read } = await run('SpaceSettings', { slug: 'work' }));
    expect(read.servers).toEqual([]);

    await run('DeleteSpace', { id: space.id });
    ({ space: read } = await run('SpaceSettings', { slug: 'work' }));
    expect(read).toBeNull();
  });
});
