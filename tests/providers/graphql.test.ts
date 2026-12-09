import { ErrorCode } from '@cubicecho/server-kit/graphql';
import { eq } from 'drizzle-orm';
import { printSchema } from 'graphql';
import { providers } from '../../server/db/tables/providers.ts';
import { objectType } from '../../server/graphql/object-type.ts';
import { createClient, schemaOf, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';

const CREATE_PROVIDER = `
  mutation ($name: String!) {
    createProvider(values: { name: $name, baseUrl: "http://ollama.lan:11434/v1" }) { id name hasApiKey }
  }
`;
const SET_KEY = `
  mutation ($id: UUID!, $apiKey: String) {
    setProviderApiKey(id: $id, apiKey: $apiKey) { id hasApiKey }
  }
`;
const READ_PROVIDERS = '{ providers { id name baseUrl hasApiKey } }';

describe('providers over GraphQL', () => {
  const box = createTestBox();
  let db: TestDb;
  let client: TestClient;

  beforeAll(async () => {
    db = await createTestDb();
    client = createClient(db, box);
  });
  afterAll(() => closeTestDb(db));
  beforeEach(() => resetTestDb(db));

  it('creates a provider and reads it back', async () => {
    const { createProvider } = await client.expectOk(CREATE_PROVIDER, { name: 'ollama' });
    const { providers: listed } = await client.expectOk(READ_PROVIDERS);
    expect(listed).toEqual([
      { id: createProvider.id, name: 'ollama', baseUrl: 'http://ollama.lan:11434/v1', hasApiKey: false },
    ]);
  });

  it('seals the key it is given and says only that one is set', async () => {
    const { createProvider } = await client.expectOk(CREATE_PROVIDER, { name: 'openai' });
    const { setProviderApiKey } = await client.expectOk(SET_KEY, { id: createProvider.id, apiKey: 'sk-secret' });
    const [row] = await db.select().from(providers).where(eq(providers.id, createProvider.id));
    expect(setProviderApiKey.hasApiKey).toBe(true);
    expect(row?.apiKeySealed).not.toContain('sk-secret');
    expect(box.open(row?.apiKeySealed ?? '')).toBe('sk-secret');
  });

  it('removes the key when given null', async () => {
    const { createProvider } = await client.expectOk(CREATE_PROVIDER, { name: 'openai' });
    await client.expectOk(SET_KEY, { id: createProvider.id, apiKey: 'sk-secret' });
    const { setProviderApiKey } = await client.expectOk(SET_KEY, { id: createProvider.id, apiKey: null });
    expect(setProviderApiKey.hasApiKey).toBe(false);
  });

  it('serves no field that could carry a sealed value', () => {
    const printed = printSchema(schemaOf(db));
    expect(printed).not.toMatch(/apiKeySealed|envSealed|headersSealed|sealingKey/);
  });

  it('serves the app’s switches without the settings row they are kept in', () => {
    const schema = schemaOf(db);
    expect(schema.getType('Setting')).toBeUndefined();
    expect(Object.keys(objectType(schema, 'App').getFields())).toEqual(['version', 'features']);
    expect(Object.keys(objectType(schema, 'Features').getFields())).toEqual(['models', 'tools', 'agents']);
  });

  it('refuses a second provider with the same name as BAD_USER_INPUT', async () => {
    await client.expectOk(CREATE_PROVIDER, { name: 'ollama' });
    const { code } = await client.expectError(CREATE_PROVIDER, { name: 'ollama' });
    expect(code).toBe(ErrorCode.BadUserInput);
  });

  it('refuses to set the key of a provider that does not exist as NOT_FOUND', async () => {
    const { code } = await client.expectError(SET_KEY, {
      id: '0190a0a0-0000-7000-8000-000000000000',
      apiKey: 'sk-secret',
    });
    expect(code).toBe(ErrorCode.NotFound);
  });
});
