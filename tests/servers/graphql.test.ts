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

  it('isolates a server by nothing until told, and by handle once it is', async () => {
    const { createServer } = await client.expectOk(CREATE_SERVER);
    const { servers: before } = await client.expectOk('{ servers { isolation } }');
    const { updateServer } = await client.expectOk(
      `mutation ($id: UUID!) { updateServer(where: { id: { eq: $id } }, set: { isolation: handle }) { isolation } }`,
      { id: createServer.id },
    );
    expect(before).toEqual([{ isolation: 'none' }]);
    expect(updateServer).toEqual({ isolation: 'handle' });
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

  describe('one key at a time', () => {
    /**
     * Makes a server with A, B and C in its env, and returns its id and what each is sealed as.
     *
     * @returns The server's id and its sealed env.
     */
    async function serverWithEnv(): Promise<{ id: string; sealed: Record<string, string> }> {
      const { createServer } = await client.expectOk(CREATE_SERVER);
      const env = [
        { name: 'A', value: 'a1' },
        { name: 'B', value: 'b1' },
        { name: 'C', value: 'c1' },
      ];
      await client.expectOk(SET_ENV, { id: createServer.id, env });
      const [row] = await db.select().from(servers).where(eq(servers.id, createServer.id));
      return { id: createServer.id, sealed: row?.envSealed ?? {} };
    }

    it('keeps a kept value as it was stored, replaces a new one, and removes one left out', async () => {
      const { id, sealed } = await serverWithEnv();
      const env = [
        { name: 'A', keep: true },
        { name: 'B', value: 'b2' },
      ];
      const { setServerEnv } = await client.expectOk(SET_ENV, { id, env });
      const [row] = await db.select().from(servers).where(eq(servers.id, id));
      expect(setServerEnv.envNames).toEqual(['A', 'B']);
      expect(row?.envSealed.A).toBe(sealed.A);
      expect(box.open(row?.envSealed.B ?? '')).toBe('b2');
      expect(row?.envSealed.C).toBeUndefined();
    });

    it('refuses to keep a name with no stored value, and changes nothing', async () => {
      const { id, sealed } = await serverWithEnv();
      const refused = await client.expectError(SET_ENV, { id, env: [{ name: 'D', keep: true }] });
      expect(refused.message).toBe('D has no stored value to keep: give it one.');
      const [row] = await db.select().from(servers).where(eq(servers.id, id));
      expect(row?.envSealed).toEqual(sealed);
    });

    it('refuses a name with neither a value nor keep', async () => {
      const { id } = await serverWithEnv();
      const refused = await client.expectError(SET_ENV, { id, env: [{ name: 'A' }] });
      expect(refused.message).toBe('A needs a value, or keep to leave the stored one.');
    });
  });
});
