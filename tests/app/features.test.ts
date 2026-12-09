import type { Server } from 'node:http';
import { ErrorCode } from '@cubicecho/server-kit/graphql';
import { HttpStatus } from '@cubicecho/server-kit/http';
import { isNull } from 'drizzle-orm';
import { createFeatureSwitches, type FeatureSwitches, loadFeatures } from '../../server/app/features.ts';
import { type App, createApp } from '../../server/app.ts';
import { runs } from '../../server/db/tables/runs.ts';
import { tasks } from '../../server/db/tables/tasks.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { Harness } from '../../server/runs/vocabulary.ts';
import { createClient, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, resetTestDb, type TestDb } from '../helpers.ts';

const SET_FEATURES = `
  mutation ($models: Boolean!, $tools: Boolean!, $agents: Boolean!) {
    setFeatures(models: $models, tools: $tools, agents: $agents) { models tools agents }
  }
`;
const READ_APP = '{ app { version features { models tools agents } } }';

const ALL_ON = { models: true, tools: true, agents: true };
const ROUTER_ONLY = { models: true, tools: true, agents: false };

describe('switching parts of the app on and off', () => {
  const box = createTestBox();
  let db: TestDb;
  let switches: FeatureSwitches;
  let client: TestClient;

  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(() => closeTestDb(db));
  beforeEach(async () => {
    await resetTestDb(db);
    switches = createFeatureSwitches();
    client = createClient(db, box, undefined, switches);
  });

  it('reads every part on, with the version, before anything was set', async () => {
    const { app } = await client.expectOk(READ_APP);
    expect(app.features).toEqual(ALL_ON);
    expect(app.version).toEqual(expect.any(String));
  });

  it('writes the switches to the settings row and to the holder', async () => {
    const { setFeatures } = await client.expectOk(SET_FEATURES, ROUTER_ONLY);
    expect(setFeatures).toEqual(ROUTER_ONLY);
    expect(switches.current()).toEqual(ROUTER_ONLY);
    expect(await loadFeatures(db)).toEqual(ROUTER_ONLY);
  });

  it.each([
    ['every part off', { models: false, tools: false, agents: false }, 'Keep at least one part on.'],
    ['agents without models', { models: false, tools: true, agents: true }, 'Agents need models and tools'],
    ['agents without tools', { models: true, tools: false, agents: true }, 'Agents need models and tools'],
  ])('refuses %s as BAD_USER_INPUT and changes nothing', async (_name, features, message) => {
    const refused = await client.expectError(SET_FEATURES, features);
    expect(refused.code).toBe(ErrorCode.BadUserInput);
    expect(refused.message).toContain(message);
    expect(switches.current()).toEqual(ALL_ON);
  });

  it('refuses to turn agents off while runs are open, saying how many', async () => {
    const [workspace] = await db.insert(workspaces).values({ slug: 'w', name: 'W' }).returning();
    const [task] = await db
      .insert(tasks)
      .values({ workspaceId: workspace?.id ?? '', title: 't' })
      .returning();
    const open = { taskId: task?.id ?? '', workerName: 'w1', harness: Harness.Claude, model: 'sonnet' };
    await db.insert(runs).values([open, open]);

    const refused = await client.expectError(SET_FEATURES, ROUTER_ONLY);
    expect(refused).toEqual({ code: ErrorCode.Conflict, message: '2 runs are open; stop them first.' });
    expect(switches.current()).toEqual(ALL_ON);

    await db.update(runs).set({ endedAt: new Date() }).where(isNull(runs.endedAt));
    expect((await client.expectOk(SET_FEATURES, ROUTER_ONLY)).setFeatures).toEqual(ROUTER_ONLY);
  });
});

describe('the doors of a part that is off', () => {
  let db: TestDb;
  let switches: FeatureSwitches;
  let app: App;
  let server: Server;
  let base: string;

  beforeAll(async () => {
    db = await createTestDb();
    switches = createFeatureSwitches();
    app = createApp({ db, box: createTestBox(), isProduction: true, features: switches });
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${portOf(server)}`;
  });
  afterAll(async () => {
    await app.closeDoors();
    await new Promise((resolve) => server.close(resolve));
    await closeTestDb(db);
  });
  afterEach(() => switches.replace(ALL_ON));

  /** A JSON-RPC tools/list, as an MCP client sends it. */
  const TOOLS_LIST = {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  };

  it.each([
    ['/v1/models', 'models', { models: false, tools: true, agents: false }, {}],
    ['/mcp/w/nowhere', 'tools', { models: true, tools: false, agents: false }, TOOLS_LIST],
    ['/mcp', 'agents', ROUTER_ONLY, TOOLS_LIST],
    ['/agents/models', 'agents', ROUTER_ONLY, {}],
    [
      '/workers/hello',
      'agents',
      ROUTER_ONLY,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
    ],
    ['/runs/abc/terminal', 'agents', ROUTER_ONLY, {}],
  ])('%s answers 404 while %s is off, and as it did once it is back on', async (path, part, switched, init) => {
    const before = await fetch(`${base}${path}`, init);
    switches.replace(switched);
    const whileOff = await fetch(`${base}${path}`, init);
    expect(whileOff.status).toBe(HttpStatus.NotFound);
    expect(await whileOff.json()).toEqual({ error: `The ${part} part of this app is off.` });
    switches.replace(ALL_ON);
    const after = await fetch(`${base}${path}`, init);
    expect(after.status).toBe(before.status);
    await Promise.all([before.body?.cancel(), after.body?.cancel()]);
  });
});
