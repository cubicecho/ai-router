import { ErrorCode } from '@cubicecho/server-kit/graphql';
import { eq } from 'drizzle-orm';
import { poolTargets } from '../../server/db/tables/pool-targets.ts';
import { pools } from '../../server/db/tables/pools.ts';
import { providers } from '../../server/db/tables/providers.ts';
import { tasks } from '../../server/db/tables/tasks.ts';
import { workspaceRunners } from '../../server/db/tables/workspace-runners.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { runnerNames } from '../../server/workspaces/runners.ts';
import { createClient, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';

const SET_RUNNERS = `
  mutation ($workspace: String!, $runners: [RunnerPick!]!) {
    setWorkspaceRunners(workspace: $workspace, runners: $runners) {
      slug
      runners(orderBy: { name: { direction: asc, priority: 1 } }) { id name harness model workerId machineId }
    }
  }
`;

const SONNET = { harness: 'claude', model: 'sonnet' };
const OPUS = { harness: 'claude', model: 'opus' };
const QWEN = { harness: 'agent-core', model: 'ollama/qwen3:32b' };

describe('setWorkspaceRunners', () => {
  const box = createTestBox();
  let db: TestDb;
  let client: TestClient;
  let workspaceId: string;

  /**
   * Sets the `work` workspace's runners.
   *
   * @param runners - The picks.
   * @returns The workspace as the mutation answered it.
   */
  // biome-ignore lint/suspicious/noExplicitAny: the test reads the fields its query asked for
  async function set(runners: object[]): Promise<any> {
    const { setWorkspaceRunners } = await client.expectOk(SET_RUNNERS, { workspace: 'work', runners });
    return setWorkspaceRunners;
  }

  beforeAll(async () => {
    db = await createTestDb();
    client = createClient(db, box);
  });
  afterAll(() => closeTestDb(db));
  beforeEach(async () => {
    await resetTestDb(db);
    const [workspace] = await db.insert(workspaces).values({ slug: 'work', name: 'Work' }).returning();
    await db.insert(providers).values({ name: 'ollama', baseUrl: 'http://o/v1' });
    workspaceId = workspace?.id ?? '';
  });

  it('makes the picks the runners, named from their models', async () => {
    const workspace = await set([SONNET, QWEN]);
    expect(workspace.runners).toEqual([
      expect.objectContaining({ name: 'qwen3:32b', ...QWEN, workerId: null, machineId: null }),
      expect.objectContaining({ name: 'sonnet', ...SONNET }),
    ]);
    expect(await set([])).toMatchObject({ runners: [] });
  });

  it('replaces the set, keeping the ids of the runners picked again, so their tasks keep them', async () => {
    const first = await set([SONNET, OPUS]);
    const sonnetId = first.runners.find((row: { name: string }) => row.name === 'sonnet').id;
    const opusId = first.runners.find((row: { name: string }) => row.name === 'opus').id;
    const [task] = await db.insert(tasks).values({ workspaceId, title: 't', runnerId: opusId }).returning();

    const second = await set([OPUS, QWEN]);
    expect(second.runners.map((row: { name: string }) => row.name)).toEqual(['opus', 'qwen3:32b']);
    expect(second.runners.find((row: { name: string }) => row.name === 'opus').id).toBe(opusId);
    expect(second.runners.some((row: { id: string }) => row.id === sonnetId)).toBe(false);
    const [read] = await db
      .select()
      .from(tasks)
      .where(eq(tasks.id, task?.id ?? ''));
    expect(read?.runnerId).toBe(opusId);
  });

  it('adds the harness to a name only to tell two apart', async () => {
    await db.insert(providers).values({ name: 'lan', baseUrl: 'http://l/v1' });
    const workspace = await set([SONNET, { harness: 'agent-core', model: 'lan/sonnet' }, QWEN]);
    expect(workspace.runners.map((row: { name: string }) => row.name)).toEqual([
      'agent-core-sonnet',
      'claude-sonnet',
      'qwen3:32b',
    ]);
  });

  it('refuses an unknown provider, and an unknown harness, changing nothing', async () => {
    await set([SONNET]);
    const unknown = await client.expectError(SET_RUNNERS, {
      workspace: 'work',
      runners: [{ harness: 'agent-core', model: 'nowhere/qwen3' }],
    });
    expect(unknown).toMatchObject({ code: ErrorCode.BadUserInput, message: 'There is no provider named "nowhere".' });
    const onOpenCode = await client.expectError(SET_RUNNERS, {
      workspace: 'work',
      runners: [{ harness: 'opencode', model: 'qwen3' }],
    });
    expect(onOpenCode).toMatchObject({ code: ErrorCode.BadUserInput, message: 'There is no pool named "qwen3".' });
    const noModel = await client.expectError(SET_RUNNERS, {
      workspace: 'work',
      runners: [{ harness: 'opencode', model: 'ollama/' }],
    });
    expect(noModel).toMatchObject({
      code: ErrorCode.BadUserInput,
      message: 'A runner on opencode names its model <provider>/<model> or a pool, not "ollama/".',
    });
    const harness = await client.expectError(SET_RUNNERS, {
      workspace: 'work',
      runners: [{ harness: 'x', model: 'y' }],
    });
    expect(harness.code).toBe(ErrorCode.BadUserInput);
    const rows = await db.select().from(workspaceRunners).where(eq(workspaceRunners.workspaceId, workspaceId));
    expect(rows.map((row) => row.name)).toEqual(['sonnet']);
  });

  it('refuses a new pick of a provider turned off, and keeps the runners already on it', async () => {
    await set([QWEN]);
    await db.update(providers).set({ enabled: false }).where(eq(providers.name, 'ollama'));
    const workspace = await set([QWEN, SONNET]);
    expect(workspace.runners.map((row: { model: string }) => row.model)).toEqual([QWEN.model, SONNET.model]);
    const off = await client.expectError(SET_RUNNERS, {
      workspace: 'work',
      runners: [QWEN, { harness: 'agent-core', model: 'ollama/llama3:8b' }],
    });
    expect(off).toMatchObject({
      code: ErrorCode.BadUserInput,
      message: 'The provider "ollama" is turned off: turn it on to pick its models.',
    });
  });

  it('takes a pool that is on as the model of a runner on /v1, and refuses one turned off', async () => {
    const [ollama] = await db.select().from(providers).where(eq(providers.name, 'ollama'));
    const [pool] = await db.insert(pools).values({ name: 'fast' }).returning();
    await db
      .insert(poolTargets)
      .values({ poolId: pool?.id ?? '', providerId: ollama?.id ?? '', model: 'qwen3', position: 0 });
    const workspace = await set([{ harness: 'agent-core', model: 'fast' }]);
    expect(workspace.runners).toEqual([
      expect.objectContaining({ name: 'fast', harness: 'agent-core', model: 'fast' }),
    ]);
    await db.update(pools).set({ enabled: false });
    const off = await client.expectError(SET_RUNNERS, {
      workspace: 'work',
      runners: [{ harness: 'opencode', model: 'fast' }],
    });
    expect(off).toMatchObject({
      code: ErrorCode.BadUserInput,
      message: 'The pool "fast" is turned off: turn it on to pick it.',
    });
  });

  it('refuses an unknown workspace', async () => {
    const error = await client.expectError(SET_RUNNERS, { workspace: 'none', runners: [] });
    expect(error.code).toBe(ErrorCode.NotFound);
  });
});

describe('runnerNames', () => {
  it('falls back to the whole model when the harness is not enough', () => {
    expect(
      runnerNames([
        { harness: 'agent-core', model: 'a/qwen3' },
        { harness: 'agent-core', model: 'b/qwen3' },
        { harness: 'claude', model: 'opus' },
      ]),
    ).toEqual(['agent-core-a/qwen3', 'agent-core-b/qwen3', 'opus']);
  });
});
