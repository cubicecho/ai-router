import type { Server } from 'node:http';
import { HttpStatus } from '@cubicecho/server-kit/http';
import { eq } from 'drizzle-orm';
import express from 'express';
import { poolTargets } from '../../server/db/tables/pool-targets.ts';
import { type Pool, pools } from '../../server/db/tables/pools.ts';
import { type Provider, providers } from '../../server/db/tables/providers.ts';
import { usage } from '../../server/db/tables/usage.ts';
import { createModelsDoor, MODELS_PATH } from '../../server/models/door.ts';
import { createPoolBalancer, type PoolBalancer } from '../../server/pools/balancer.ts';
import { PoolAffinity, PoolStrategy, TargetOutcome } from '../../server/pools/vocabulary.ts';
import { createModelLists } from '../../server/providers/model-lists.ts';
import { createUsageLog, type UsageLog } from '../../server/usage/log.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, resetTestDb, type TestDb } from '../helpers.ts';
import { FAKE_PROVIDER_KEY, FAKE_PROVIDER_MODELS, type FakeProvider, startFakeProvider } from './fake-provider.ts';

/** Where no provider listens: a call there fails to connect, which the door answers 502. */
const NOWHERE_URL = 'http://127.0.0.1:1/v1';

/** The model every target serves. */
const MODEL = FAKE_PROVIDER_MODELS[0] ?? '';

describe('pools on /v1', () => {
  const box = createTestBox();
  let db: TestDb;
  let left: FakeProvider;
  let right: FakeProvider;
  let server: Server;
  let base: string;
  let usageLog: UsageLog;
  let balancer: PoolBalancer;
  let leftRow: Provider;
  let rightRow: Provider;

  /**
   * Posts a chat call to the door.
   *
   * @param body - The body.
   * @param headers - Headers beside the content type.
   * @returns The response, its body read.
   */
  const chat = async (body: Record<string, unknown>, headers: Record<string, string> = {}) => {
    const response = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    return { status: response.status, json: await response.json() };
  };

  /**
   * Makes a pool over the given providers' {@link MODEL}, in order.
   *
   * @param targets - The providers.
   * @param values - What differs from a least-busy pool named `fast` with no affinity.
   * @returns The pool.
   */
  const makePool = async (targets: readonly Provider[], values: Partial<Pool> = {}): Promise<Pool> => {
    const [pool] = await db
      .insert(pools)
      .values({ name: 'fast', affinity: PoolAffinity.None, ...values })
      .returning();
    if (pool === undefined) {
      throw new Error('The pool was not made.');
    }
    await db
      .insert(poolTargets)
      .values(
        targets.map((provider, position) => ({ poolId: pool.id, providerId: provider.id, model: MODEL, position })),
      );
    return pool;
  };

  /**
   * How many chat calls each fake provider was sent.
   *
   * @returns The left's and the right's counts.
   */
  const callCounts = () => [left.calls.length, right.calls.length];

  beforeAll(async () => {
    db = await createTestDb();
    left = await startFakeProvider();
    right = await startFakeProvider();
    usageLog = createUsageLog(db);
    balancer = createPoolBalancer();
    const modelLists = createModelLists(box);
    const door = createModelsDoor({ db, box, modelLists, usage: usageLog, pools: balancer });
    server = express().use(MODELS_PATH, door).listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${portOf(server)}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await left.close();
    await right.close();
    await closeTestDb(db);
  });
  beforeEach(async () => {
    await usageLog.settle();
    await resetTestDb(db);
    left.calls.length = 0;
    right.calls.length = 0;
    const apiKeySealed = box.seal(FAKE_PROVIDER_KEY);
    const rows = await db
      .insert(providers)
      .values([
        { name: 'left', baseUrl: left.baseUrl, apiKeySealed },
        { name: 'right', baseUrl: right.baseUrl, apiKeySealed },
      ])
      .returning();
    [leftRow, rightRow] = rows as [Provider, Provider];
  });

  it('sends a call that names a pool to a target, with the model as its provider names it', async () => {
    await makePool([leftRow, rightRow]);
    const answer = await chat({ model: 'fast', messages: [] });
    expect(answer.status).toBe(HttpStatus.Ok);
    expect(left.calls[0]?.body.model).toBe(MODEL);
  });

  it('takes the targets in turn with round-robin', async () => {
    await makePool([leftRow, rightRow], { strategy: PoolStrategy.RoundRobin });
    for (const _ of [1, 2, 3, 4]) {
      await chat({ model: 'fast', messages: [] });
    }
    expect(callCounts()).toEqual([2, 2]);
  });

  it('takes any target with random', async () => {
    await makePool([leftRow, rightRow], { strategy: PoolStrategy.Random });
    for (const _ of [1, 2, 3, 4, 5, 6]) {
      expect((await chat({ model: 'fast', messages: [] })).status).toBe(HttpStatus.Ok);
    }
    expect(left.calls.length + right.calls.length).toBe(6);
  });

  it('keeps a session, or a conversation, on one target when the pool is sticky', async () => {
    await makePool([leftRow, rightRow], { strategy: PoolStrategy.RoundRobin, affinity: PoolAffinity.Sticky });
    for (const _ of [1, 2, 3]) {
      await chat({ model: 'fast', messages: [] }, { 'x-session-id': 'one' });
    }
    expect(callCounts().sort()).toEqual([0, 3]);
    left.calls.length = 0;
    right.calls.length = 0;
    const opening = [
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Hi' },
    ];
    await chat({ model: 'fast', messages: opening });
    await chat({ model: 'fast', messages: [...opening, { role: 'assistant', content: 'Hello' }] });
    expect(callCounts().sort()).toEqual([0, 2]);
  });

  it('skips a target whose provider is off', async () => {
    await makePool([leftRow, rightRow], { strategy: PoolStrategy.RoundRobin });
    await db.update(providers).set({ enabled: false }).where(eq(providers.id, leftRow.id));
    for (const _ of [1, 2, 3]) {
      expect((await chat({ model: 'fast', messages: [] })).status).toBe(HttpStatus.Ok);
    }
    expect(callCounts()).toEqual([0, 3]);
  });

  it("answers 503 no_target in OpenAI's envelope when every target's provider is off", async () => {
    await makePool([leftRow, rightRow]);
    await db.update(providers).set({ enabled: false });
    const answer = await chat({ model: 'fast', messages: [] });
    expect(answer.status).toBe(HttpStatus.ServiceUnavailable);
    expect(answer.json).toEqual({
      error: {
        message: 'The pool "fast" has no target whose provider is on.',
        type: 'api_error',
        param: 'model',
        code: 'no_target',
      },
    });
  });

  it('answers model_not_found for a pool turned off', async () => {
    await makePool([leftRow], { enabled: false });
    const answer = await chat({ model: 'fast', messages: [] });
    expect(answer.status).toBe(HttpStatus.NotFound);
    expect(answer.json.error.code).toBe('model_not_found');
  });

  it('lists the pools that are on as models owned by pool', async () => {
    await makePool([leftRow]);
    await db.insert(pools).values({ name: 'off', enabled: false });
    const { data } = await (await fetch(`${base}/v1/models`)).json();
    const owned = data.filter((model: { owned_by: string }) => model.owned_by === 'pool');
    expect(owned).toEqual([{ id: 'fast', object: 'model', created: 0, owned_by: 'pool' }]);
    const one = await fetch(`${base}/v1/models/fast`);
    expect(await one.json()).toEqual({ id: 'fast', object: 'model', created: 0, owned_by: 'pool' });
    expect((await fetch(`${base}/v1/models/off`)).status).toBe(HttpStatus.NotFound);
  });

  it('counts a call under the provider and model that answered it', async () => {
    await makePool([rightRow]);
    await chat({ model: 'fast', messages: [] });
    await usageLog.settle();
    const rows = await db
      .select({ providerId: usage.providerId, model: usage.model, requests: usage.requests })
      .from(usage);
    expect(rows).toEqual([{ providerId: rightRow.id, model: MODEL, requests: 1 }]);
  });

  it("keeps each target's last outcome, and frees its slot when the answer ends", async () => {
    const [nowhere] = await db.insert(providers).values({ name: 'nowhere', baseUrl: NOWHERE_URL }).returning();
    if (nowhere === undefined) {
      throw new Error('The provider was not made.');
    }
    await makePool([nowhere, leftRow], { strategy: PoolStrategy.RoundRobin });
    expect((await chat({ model: 'fast', messages: [] })).status).toBe(HttpStatus.BadGateway);
    expect((await chat({ model: 'fast', messages: [] })).status).toBe(HttpStatus.Ok);
    expect(balancer.loadOf(nowhere.id, MODEL)).toMatchObject({ inFlight: 0, lastOutcome: TargetOutcome.Failed });
    expect(balancer.loadOf(leftRow.id, MODEL)).toMatchObject({ inFlight: 0, lastOutcome: TargetOutcome.Ok });
  });
});
