import { ErrorCode } from '@cubicecho/server-kit/graphql';
import { eq } from 'drizzle-orm';
import { poolTargets } from '../../server/db/tables/pool-targets.ts';
import { pools } from '../../server/db/tables/pools.ts';
import { providers } from '../../server/db/tables/providers.ts';
import { POOLS_DEFAULTS } from '../../server/defaults.ts';
import { createPoolBalancer, type PoolBalancer } from '../../server/pools/balancer.ts';
import { TargetOutcome } from '../../server/pools/vocabulary.ts';
import { createClient, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';

const SAVE_POOL = `
  mutation (
    $id: UUID
    $name: String!
    $strategy: PoolsStrategyEnum!
    $affinity: PoolsAffinityEnum!
    $maxLoadFactor: Float
    $enabled: Boolean!
    $targets: [PoolTargetInput!]!
  ) {
    savePool(
      id: $id
      name: $name
      strategy: $strategy
      affinity: $affinity
      maxLoadFactor: $maxLoadFactor
      enabled: $enabled
      targets: $targets
    ) {
      id
      name
      strategy
      affinity
      maxLoadFactor
      enabled
      targets(orderBy: { position: { direction: asc, priority: 1 } }) { model position provider { name } }
    }
  }
`;

/** An id no provider has: the targets are refused before any is looked up. */
const NO_ID = '00000000-0000-7000-8000-000000000000';

const POOL_LOAD = `
  query ($name: String!) {
    poolLoad(name: $name) { providerName model position providerEnabled inFlight lastOutcome lastOutcomeAt }
  }
`;

describe('pools in GraphQL', () => {
  const box = createTestBox();
  let db: TestDb;
  let balancer: PoolBalancer;
  let client: TestClient;
  let ollamaId: string;
  let labId: string;

  /**
   * The arguments of a save, a sticky least-busy pool over both providers unless told otherwise.
   *
   * @param overrides - What differs.
   * @returns The variables.
   */
  const saveArgs = (overrides: Record<string, unknown> = {}) => ({
    name: 'fast',
    strategy: 'least_busy',
    affinity: 'sticky',
    maxLoadFactor: null,
    enabled: true,
    targets: [
      { providerId: labId, model: 'qwen3' },
      { providerId: ollamaId, model: 'qwen3' },
    ],
    ...overrides,
  });

  beforeAll(async () => {
    db = await createTestDb();
    balancer = createPoolBalancer();
    client = createClient(db, box, undefined, undefined, undefined, balancer);
  });
  afterAll(() => closeTestDb(db));
  beforeEach(async () => {
    await resetTestDb(db);
    const rows = await db
      .insert(providers)
      .values([
        { name: 'ollama', baseUrl: 'http://o/v1' },
        { name: 'lab', baseUrl: 'http://l/v1' },
      ])
      .returning();
    ollamaId = rows[0]?.id ?? '';
    labId = rows[1]?.id ?? '';
  });

  it('makes a pool with its targets in order, and lists it', async () => {
    const { savePool } = await client.expectOk(SAVE_POOL, saveArgs({ maxLoadFactor: 1.5 }));
    expect(savePool).toMatchObject({
      name: 'fast',
      strategy: 'least_busy',
      affinity: 'sticky',
      maxLoadFactor: 1.5,
      enabled: true,
      targets: [
        { model: 'qwen3', position: 0, provider: { name: 'lab' } },
        { model: 'qwen3', position: 1, provider: { name: 'ollama' } },
      ],
    });
    const { pools: listed } = await client.expectOk('{ pools { name targets { model } } }');
    expect(listed).toEqual([{ name: 'fast', targets: [{ model: 'qwen3' }, { model: 'qwen3' }] }]);
  });

  it('changes a pool by its id, replacing its targets', async () => {
    const { savePool: made } = await client.expectOk(SAVE_POOL, saveArgs());
    const { savePool } = await client.expectOk(
      SAVE_POOL,
      saveArgs({
        id: made.id,
        name: 'quick',
        strategy: 'round_robin',
        affinity: 'none',
        enabled: false,
        targets: [{ providerId: ollamaId, model: 'llama3' }],
      }),
    );
    expect(savePool).toMatchObject({
      id: made.id,
      name: 'quick',
      strategy: 'round_robin',
      affinity: 'none',
      enabled: false,
      targets: [{ model: 'llama3', position: 0, provider: { name: 'ollama' } }],
    });
    expect(await db.select().from(poolTargets)).toHaveLength(1);
  });

  it.each([
    ['a name with a slash', { name: 'a/b' }, 'A pool name is letters'],
    ["a provider's name", { name: 'ollama' }, 'A provider is named "ollama"'],
    ['a load factor under 1', { maxLoadFactor: 0.5 }, 'A max load factor is at least 1.'],
    ['no targets', { targets: [] }, 'A pool needs at least one target.'],
    [
      'more targets than the most',
      {
        targets: Array.from({ length: POOLS_DEFAULTS.maxTargets + 1 }, (_, index) => ({
          providerId: NO_ID,
          model: `m${index}`,
        })),
      },
      `A pool has at most ${POOLS_DEFAULTS.maxTargets} targets.`,
    ],
  ])('refuses %s', async (_what, overrides, message) => {
    const error = await client.expectError(SAVE_POOL, saveArgs(overrides));
    expect(error.code).toBe(ErrorCode.BadUserInput);
    expect(error.message).toContain(message);
  });

  it('refuses a name another pool has, and a target given twice, writing nothing', async () => {
    await client.expectOk(SAVE_POOL, saveArgs());
    const taken = await client.expectError(SAVE_POOL, saveArgs({ targets: [{ providerId: ollamaId, model: 'x' }] }));
    expect(taken).toMatchObject({ code: ErrorCode.BadUserInput, message: 'A pool with that name already exists.' });
    const twice = await client.expectError(
      SAVE_POOL,
      saveArgs({
        name: 'twice',
        targets: [
          { providerId: ollamaId, model: 'x' },
          { providerId: ollamaId, model: ' x ' },
        ],
      }),
    );
    expect(twice.code).toBe(ErrorCode.BadUserInput);
    expect(await db.select().from(poolTargets)).toHaveLength(2);
  });

  it('deletes a pool with its targets', async () => {
    const { savePool } = await client.expectOk(SAVE_POOL, saveArgs());
    await client.expectOk('mutation ($id: UUID!) { deletePool(where: { id: { eq: $id } }) { id } }', {
      id: savePool.id,
    });
    expect(await db.select().from(poolTargets)).toEqual([]);
  });

  it("tells each target's load and last outcome", async () => {
    await client.expectOk(SAVE_POOL, saveArgs());
    const { poolLoad: idle } = await client.expectOk(POOL_LOAD, { name: 'fast' });
    expect(idle).toEqual([
      expect.objectContaining({ providerName: 'lab', inFlight: 0, lastOutcome: null, providerEnabled: true }),
      expect.objectContaining({ providerName: 'ollama', inFlight: 0, lastOutcome: null }),
    ]);
    const [lab] = await db.select().from(providers).where(eq(providers.name, 'lab'));
    const [ollama] = await db.select().from(providers).where(eq(providers.name, 'ollama'));
    const candidates = [lab, ollama].flatMap((provider) =>
      provider === undefined ? [] : [{ provider, model: 'qwen3' }],
    );
    const [pool] = await db.select().from(pools);
    if (pool === undefined) {
      throw new Error('The pool was not saved.');
    }
    balancer.acquire(pool, candidates, undefined).finish(TargetOutcome.Failed);
    balancer.acquire(pool, candidates, undefined);
    const { poolLoad } = await client.expectOk(POOL_LOAD, { name: 'fast' });
    expect(poolLoad).toEqual([
      expect.objectContaining({ providerName: 'lab', inFlight: 1, lastOutcome: 'failed' }),
      expect.objectContaining({ providerName: 'ollama', inFlight: 0, lastOutcome: null }),
    ]);
    expect(poolLoad[0].lastOutcomeAt).not.toBeNull();
  });

  it('refuses the load of a pool that does not exist', async () => {
    const error = await client.expectError(POOL_LOAD, { name: 'none' });
    expect(error.code).toBe(ErrorCode.NotFound);
  });
});
