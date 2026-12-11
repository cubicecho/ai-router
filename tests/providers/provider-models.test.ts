import { providers } from '../../server/db/tables/providers.ts';
import { ModelListSkip } from '../../server/providers/vocabulary.ts';
import { createClient, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import {
  FAKE_LOADED_MODEL,
  FAKE_PROVIDER_KEY,
  FAKE_SERVED_WINDOW,
  type FakeProvider,
  startFakeProvider,
} from '../models/fake-provider.ts';

const PROVIDER_MODELS = `
  query ($refresh: Boolean! = false) {
    providerModels(refresh: $refresh) {
      provider { name }
      models { id contextLength }
      skipped { reason message }
    }
  }
`;
const UPDATE_KEY = `
  mutation ($id: UUID!, $apiKey: String) { setProviderApiKey(id: $id, apiKey: $apiKey) { id } }
`;
const UPDATE_URL = `
  mutation ($id: UUID!, $baseUrl: String!) {
    updateProvider(where: { id: { eq: $id } }, set: { baseUrl: $baseUrl }) { id }
  }
`;
const SET_HEADERS = `
  mutation ($id: UUID!, $headers: [SecretEntryInput!]!) { setProviderHeaders(id: $id, headers: $headers) { id } }
`;
const TURN = `
  mutation ($id: UUID!, $enabled: Boolean!) {
    updateProvider(where: { id: { eq: $id } }, set: { enabled: $enabled }) { id }
  }
`;
const DELETE_PROVIDER = 'mutation ($id: UUID!) { deleteProvider(where: { id: { eq: $id } }) { id } }';

/** A provider's list, as the query answers it. */
interface ListAnswer {
  provider: { name: string };
  models: Array<{ id: string; contextLength: number | null }>;
  skipped: { reason: string; message: string } | null;
}

describe('providerModels', () => {
  const box = createTestBox();
  let db: TestDb;
  let client: TestClient;
  let provider: FakeProvider;

  /**
   * Adds a provider.
   *
   * @param name - Its name.
   * @param baseUrl - Where it is.
   * @param apiKey - Its key.
   * @returns Its id.
   */
  const addProvider = async (name: string, baseUrl: string, apiKey = FAKE_PROVIDER_KEY): Promise<string> => {
    const [row] = await db
      .insert(providers)
      .values({ name, baseUrl, apiKeySealed: box.seal(apiKey) })
      .returning();
    if (row === undefined) {
      throw new Error('The provider was not written.');
    }
    return row.id;
  };

  /**
   * Reads every provider's list.
   *
   * @param refresh - Whether to ask every provider now.
   * @returns The lists.
   */
  const readLists = async (refresh = false): Promise<ListAnswer[]> =>
    (await client.expectOk(PROVIDER_MODELS, { refresh })).providerModels;

  beforeAll(async () => {
    db = await createTestDb();
    provider = await startFakeProvider({ llamaCpp: true });
  });
  afterAll(async () => {
    await provider.close();
    await closeTestDb(db);
  });
  beforeEach(async () => {
    await resetTestDb(db);
    client = createClient(db, box);
    provider.gets.length = 0;
  });

  it('lists each provider by name, with its models or why it was skipped', async () => {
    await addProvider('llama', provider.baseUrl);
    await addProvider('badkey', provider.baseUrl, 'sk-wrong');
    await addProvider('gone', 'http://127.0.0.1:1/v1');
    const lists = await readLists();
    expect(lists.map(({ provider: { name }, skipped }) => [name, skipped?.reason ?? null])).toEqual([
      ['badkey', ModelListSkip.RefusedKey],
      ['gone', ModelListSkip.Unreachable],
      ['llama', null],
    ]);
    expect(lists[0]?.skipped?.message).toBe('The provider answered 401 Unauthorized.');
    expect(lists[2]?.models).toEqual([
      { id: FAKE_LOADED_MODEL, contextLength: FAKE_SERVED_WINDOW },
      { id: 'llama3:8b', contextLength: null },
    ]);
  });

  it('reads the kept list, and asks again on refresh', async () => {
    await addProvider('llama', provider.baseUrl);
    await readLists();
    await readLists();
    const listsAsked = () => provider.gets.filter((path) => path === '/v1/models').length;
    expect(listsAsked()).toBe(1);
    await readLists(true);
    expect(listsAsked()).toBe(2);
  });

  it("drops a provider's kept list when its key or row is written", async () => {
    const id = await addProvider('llama', provider.baseUrl, 'sk-wrong');
    expect((await readLists())[0]?.skipped?.reason).toBe(ModelListSkip.RefusedKey);
    await client.expectOk(UPDATE_KEY, { id, apiKey: FAKE_PROVIDER_KEY });
    expect((await readLists())[0]?.skipped).toBeNull();
    await client.expectOk(UPDATE_URL, { id, baseUrl: 'http://127.0.0.1:1/v1' });
    expect((await readLists())[0]?.skipped?.reason).toBe(ModelListSkip.Unreachable);
  });

  it("drops a provider's kept list when its headers are set, and asks with them", async () => {
    const id = await addProvider('llama', provider.baseUrl, 'sk-wrong');
    expect((await readLists())[0]?.skipped?.reason).toBe(ModelListSkip.RefusedKey);
    const headers = [{ name: 'Authorization', value: `Bearer ${FAKE_PROVIDER_KEY}` }];
    await client.expectOk(SET_HEADERS, { id, headers });
    expect((await readLists())[0]?.skipped).toBeNull();
  });

  it('lists no provider that is off, and lists it again once it is on', async () => {
    const id = await addProvider('llama', provider.baseUrl);
    await readLists();
    await client.expectOk(TURN, { id, enabled: false });
    expect(await readLists()).toEqual([]);
    provider.gets.length = 0;
    await client.expectOk(TURN, { id, enabled: true });
    expect((await readLists()).map((list) => list.provider.name)).toEqual(['llama']);
    expect(provider.gets).toContain('/v1/models');
  });

  it('lists no deleted provider', async () => {
    const id = await addProvider('llama', provider.baseUrl);
    await readLists();
    await client.expectOk(DELETE_PROVIDER, { id });
    expect(await readLists()).toEqual([]);
  });
});
