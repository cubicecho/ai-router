import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ErrorCode } from '@cubicecho/server-kit/graphql';
import { eq } from 'drizzle-orm';
import { providers } from '../../server/db/tables/providers.ts';
import { testProvider } from '../../server/providers/test-provider.ts';
import { createClient, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import {
  FAKE_PROVIDER_KEY,
  FAKE_PROVIDER_MODELS,
  type FakeProvider,
  startFakeProvider,
} from '../models/fake-provider.ts';

const TEST_PROVIDER = `
  query ($id: UUID!) {
    testProvider(id: $id) { ok models error }
  }
`;

/** How long the test of a silent provider waits, in seconds. */
const SHORT_TIMEOUT_SECONDS = 0.2;

describe('testProvider', () => {
  const box = createTestBox();
  let db: TestDb;
  let client: TestClient;
  let provider: FakeProvider;

  /**
   * Adds a provider.
   *
   * @param baseUrl - Where it is.
   * @param apiKey - Its key, sealed before it is stored.
   * @returns Its id.
   */
  const addProvider = async (baseUrl: string, apiKey: string): Promise<string> => {
    const [row] = await db
      .insert(providers)
      .values({ name: 'fake', baseUrl, apiKeySealed: box.seal(apiKey) })
      .returning();
    if (row === undefined) {
      throw new Error('The provider was not written.');
    }
    return row.id;
  };

  beforeAll(async () => {
    db = await createTestDb();
    client = createClient(db, box);
    provider = await startFakeProvider();
  });
  afterAll(async () => {
    await provider.close();
    await closeTestDb(db);
  });
  beforeEach(() => resetTestDb(db));

  it("lists the provider's models, asked with its key", async () => {
    const id = await addProvider(provider.baseUrl, FAKE_PROVIDER_KEY);
    const { testProvider } = await client.expectOk(TEST_PROVIDER, { id });
    expect(testProvider).toEqual({ ok: true, models: FAKE_PROVIDER_MODELS, error: null });
  });

  it('asks with its own headers too, and tests one turned off', async () => {
    const id = await addProvider(provider.baseUrl, FAKE_PROVIDER_KEY);
    await db
      .update(providers)
      .set({ enabled: false, headersSealed: { 'x-team': box.seal('lab') } })
      .where(eq(providers.id, id));
    provider.headers.length = 0;
    const { testProvider } = await client.expectOk(TEST_PROVIDER, { id });
    expect(testProvider.ok).toBe(true);
    expect(provider.headers).toEqual([expect.objectContaining({ 'x-team': 'lab' })]);
  });

  it('tells a refusal in error', async () => {
    const id = await addProvider(provider.baseUrl, 'sk-wrong');
    const { testProvider } = await client.expectOk(TEST_PROVIDER, { id });
    expect(testProvider).toEqual({ ok: false, models: [], error: 'The provider answered 401 Unauthorized.' });
  });

  it('tells a provider that cannot be reached in error', async () => {
    const id = await addProvider('http://127.0.0.1:1/v1', FAKE_PROVIDER_KEY);
    const { testProvider } = await client.expectOk(TEST_PROVIDER, { id });
    expect(testProvider.ok).toBe(false);
    expect(testProvider.error).toEqual(expect.any(String));
  });

  it('gives up on a provider that never answers, and says how long it waited', async () => {
    const silent = createServer(() => undefined);
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    const { port } = silent.address() as AddressInfo;
    try {
      const id = await addProvider(`http://127.0.0.1:${port}/v1`, FAKE_PROVIDER_KEY);
      const [row] = await db.select().from(providers).where(eq(providers.id, id));
      if (row === undefined) {
        throw new Error('The provider was not written.');
      }
      const answer = await testProvider(row, box, { testTimeoutSeconds: SHORT_TIMEOUT_SECONDS });
      expect(answer).toEqual({ ok: false, models: [], error: `Unreachable after ${SHORT_TIMEOUT_SECONDS}s` });
    } finally {
      silent.closeAllConnections();
      await new Promise((resolve) => silent.close(resolve));
    }
  });

  it('refuses a provider that does not exist as NOT_FOUND', async () => {
    const { code } = await client.expectError(TEST_PROVIDER, { id: '0190a0a0-0000-7000-8000-000000000000' });
    expect(code).toBe(ErrorCode.NotFound);
  });
});
