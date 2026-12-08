import { eq } from 'drizzle-orm';
import { servers } from '../../server/db/tables/servers.ts';
import { createClient, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';

const CREATE_SERVER = `
  mutation {
    createServer(values: { name: "github", kind: command, command: "npx", args: ["github-mcp"] }) { id }
  }
`;
const SET_ENV = `
  mutation ($id: UUID!, $env: [SecretEntryInput!]!) {
    setServerEnv(id: $id, env: $env) { envNames headerNames }
  }
`;

describe('servers over GraphQL', () => {
  const box = createTestBox();
  let db: TestDb;
  let client: TestClient;

  beforeAll(async () => {
    db = await createTestDb();
    client = createClient(db, box);
  });
  afterAll(() => closeTestDb(db));
  beforeEach(() => resetTestDb(db));

  it('seals the env it is given and serves only its names', async () => {
    const { createServer } = await client.expectOk(CREATE_SERVER);
    const env = [{ name: 'GITHUB_TOKEN', value: 'ghp_secret' }];
    const { setServerEnv } = await client.expectOk(SET_ENV, { id: createServer.id, env });
    const [row] = await db.select().from(servers).where(eq(servers.id, createServer.id));
    expect(setServerEnv).toEqual({ envNames: ['GITHUB_TOKEN'], headerNames: [] });
    expect(box.open(row?.envSealed.GITHUB_TOKEN ?? '')).toBe('ghp_secret');
  });

  it('reads the env names on a list', async () => {
    const { createServer } = await client.expectOk(CREATE_SERVER);
    await client.expectOk(SET_ENV, {
      id: createServer.id,
      env: [
        { name: 'B', value: '2' },
        { name: 'A', value: '1' },
      ],
    });
    const { servers: listed } = await client.expectOk('{ servers { id envNames } }');
    expect(listed).toEqual([{ id: createServer.id, envNames: ['A', 'B'] }]);
  });
});
