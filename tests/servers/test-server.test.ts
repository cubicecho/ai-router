import path from 'node:path';
import { createClient, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import { FIXTURE_HEADER, type HttpFixture, startHttpFixture } from '../tools/fixture-http.ts';

const STDIO_FIXTURE = path.join(import.meta.dirname, '../fixtures/stdio-server.ts');

const CREATE_URL_SERVER = `
  mutation ($url: String!) {
    createServer(values: { name: "remote", kind: url, url: $url }) { id }
  }
`;
const CREATE_COMMAND_SERVER = `
  mutation ($command: String!, $args: JSON!) {
    createServer(values: { name: "local", kind: command, command: $command, args: $args }) { id }
  }
`;
const TEST_SERVER = `
  mutation ($id: ID!) {
    testServer(id: $id) { ok tools { name description } error }
  }
`;

describe('testServer', () => {
  const box = createTestBox();
  let db: TestDb;
  let client: TestClient;
  let fixture: HttpFixture;

  beforeAll(async () => {
    db = await createTestDb();
    client = createClient(db, box);
    fixture = await startHttpFixture();
  });
  afterAll(async () => {
    await fixture.close();
    await closeTestDb(db);
  });
  beforeEach(() => resetTestDb(db));

  it('lists the tools of a url server that answers', async () => {
    const { createServer } = await client.expectOk(CREATE_URL_SERVER, { url: fixture.url });
    await client.expectOk(
      `mutation ($id: UUID!) { setServerHeaders(id: $id, headers: [{ name: "${FIXTURE_HEADER}", value: "x" }]) { id } }`,
      { id: createServer.id },
    );
    const { testServer } = await client.expectOk(TEST_SERVER, { id: createServer.id });
    expect(testServer).toEqual({
      ok: true,
      tools: [
        { name: 'echo', description: 'Echoes its text.' },
        { name: 'secret', description: 'Answers the secret it was given.' },
        { name: 'names', description: 'Names its fixture, as a list.' },
        { name: 'link', description: 'Links to the notes, and embeds them.' },
        { name: 'ask', description: 'Asks which colour, and answers what it heard.' },
      ],
      error: null,
    });
  });

  it('lists the tools of a command server', async () => {
    const { createServer } = await client.expectOk(CREATE_COMMAND_SERVER, {
      command: process.execPath,
      args: [STDIO_FIXTURE],
    });
    const { testServer } = await client.expectOk(TEST_SERVER, { id: createServer.id });
    expect(testServer.ok).toBe(true);
    expect(testServer.tools.map(({ name }: { name: string }) => name)).toEqual([
      'echo',
      'secret',
      'names',
      'link',
      'ask',
    ]);
  });

  it('says why a server that does not start failed', async () => {
    const { createServer } = await client.expectOk(CREATE_COMMAND_SERVER, {
      command: process.execPath,
      args: ['-e', 'console.error("no such server"); process.exit(1)'],
    });
    const { testServer } = await client.expectOk(TEST_SERVER, { id: createServer.id });
    expect(testServer.ok).toBe(false);
    expect(testServer.tools).toEqual([]);
    expect(testServer.error).toContain('no such server');
  });

  it('refuses a server that does not exist', async () => {
    const refused = await client.expectError(TEST_SERVER, { id: '01900000-0000-7000-8000-000000000000' });
    expect(refused.message).toBe('Server not found.');
  });
});
