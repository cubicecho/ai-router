import path from 'node:path';
import { ErrorCode } from '@cubicecho/server-kit/graphql';
import { servers } from '../../server/db/tables/servers.ts';
import { ServerIsolation } from '../../server/servers/vocabulary.ts';
import { createWorkspaceTools, type WorkspaceTools } from '../../server/tools/workspace-tools.ts';
import { NOTES_URI } from '../fixtures/fixture-tools.ts';
import { createClient, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, type TestDb } from '../helpers.ts';

const STDIO_FIXTURE = path.join(import.meta.dirname, '../fixtures/stdio-server.ts');
const COUNTER_FIXTURE = path.join(import.meta.dirname, '../fixtures/counter-server.ts');
const MISSING_ID = '01900000-0000-7000-8000-000000000000';

const CAPABILITIES = `
  query ($id: UUID!) {
    serverCapabilities(id: $id) {
      tools { name title description inputSchema }
      resources { uri name mimeType }
      resourceTemplates { uriTemplate name }
      prompts { name description arguments { name required } }
      error
    }
  }
`;
const CALL_TOOL = `
  mutation ($id: UUID!, $name: String!, $arguments: JSON) {
    callServerTool(id: $id, name: $name, arguments: $arguments) { result durationMs error }
  }
`;
const READ_RESOURCE = `
  mutation ($id: UUID!, $uri: String!) { readServerResource(id: $id, uri: $uri) { result durationMs error } }
`;
const GET_PROMPT = `
  mutation ($id: UUID!, $name: String!, $arguments: JSON) {
    getServerPrompt(id: $id, name: $name, arguments: $arguments) { result durationMs error }
  }
`;
const RUNTIME = 'query ($id: UUID!) { server(where: { id: { eq: $id } }) { runtime { callCount handles } } }';

describe("a server's capabilities, tried from its page", () => {
  const box = createTestBox();
  let db: TestDb;
  let tools: WorkspaceTools;
  let client: TestClient;
  let localId: string;
  let counterId: string;

  beforeAll(async () => {
    db = await createTestDb();
    tools = createWorkspaceTools({ db, box });
    client = createClient(db, box, undefined, undefined, tools);
    const [local, counter] = await db
      .insert(servers)
      .values([
        { name: 'local', kind: 'command', command: process.execPath, args: [STDIO_FIXTURE] },
        {
          name: 'counter',
          kind: 'command',
          command: process.execPath,
          args: [COUNTER_FIXTURE],
          isolation: ServerIsolation.Handle,
        },
      ])
      .returning();
    if (local === undefined || counter === undefined) {
      throw new Error('The servers were not inserted.');
    }
    localId = local.id;
    counterId = counter.id;
  });
  afterAll(async () => {
    await tools.close();
    await closeTestDb(db);
  });

  it('lists its tools with their schemas, its resources, templates and prompts', async () => {
    const { serverCapabilities } = await client.expectOk(CAPABILITIES, { id: localId });
    expect(serverCapabilities.error).toBeNull();
    expect(serverCapabilities.tools.map(({ name }: { name: string }) => name)).toEqual([
      'echo',
      'secret',
      'names',
      'link',
      'ask',
    ]);
    expect(serverCapabilities.tools[0]).toMatchObject({
      description: 'Echoes its text.',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    });
    expect(serverCapabilities.resources).toEqual([{ uri: NOTES_URI, name: 'notes', mimeType: 'text/plain' }]);
    expect(serverCapabilities.resourceTemplates).toEqual([{ uriTemplate: `${NOTES_URI}/{id}`, name: 'note' }]);
    expect(serverCapabilities.prompts).toEqual([
      { name: 'greet', description: 'Greets someone.', arguments: [{ name: 'name', required: true }] },
    ]);
  });

  it('calls a tool, and counts the call in its runtime', async () => {
    const before = await client.expectOk(RUNTIME, { id: localId });
    const { callServerTool } = await client.expectOk(CALL_TOOL, {
      id: localId,
      name: 'echo',
      arguments: { text: 'hi' },
    });
    expect(callServerTool.error).toBeNull();
    expect(callServerTool.result.content).toEqual([{ type: 'text', text: 'stdio: hi' }]);
    expect(callServerTool.durationMs).toEqual(expect.any(Number));
    const after = await client.expectOk(RUNTIME, { id: localId });
    expect(after.server.runtime.callCount).toBe(before.server.runtime.callCount + 1);
  });

  it("declines a server's question at once, with no client to ask", async () => {
    const { callServerTool } = await client.expectOk(CALL_TOOL, { id: localId, name: 'ask', arguments: {} });
    expect(callServerTool.result.content).toEqual([{ type: 'text', text: 'stdio heard decline' }]);
  });

  it('reads a resource and gets a prompt', async () => {
    const { readServerResource } = await client.expectOk(READ_RESOURCE, { id: localId, uri: NOTES_URI });
    expect(readServerResource.result.contents).toEqual([{ uri: NOTES_URI, text: 'stdio notes' }]);
    const { getServerPrompt } = await client.expectOk(GET_PROMPT, {
      id: localId,
      name: 'greet',
      arguments: { name: 'Ada' },
    });
    expect(getServerPrompt.result.messages).toEqual([
      { role: 'user', content: { type: 'text', text: 'stdio greets Ada' } },
    ]);
  });

  it("answers a server's refusal as the try's error, not a GraphQL error", async () => {
    const { callServerTool } = await client.expectOk(CALL_TOOL, { id: localId, name: 'nope' });
    expect(callServerTool).toMatchObject({ result: null, error: 'The server has no tool nope.' });
    const { readServerResource } = await client.expectOk(READ_RESOURCE, { id: localId, uri: 'fixture://missing' });
    expect(readServerResource.result).toBeNull();
    expect(readServerResource.error).toEqual(expect.any(String));
    const { getServerPrompt } = await client.expectOk(GET_PROMPT, { id: localId, name: 'greet' });
    expect(getServerPrompt.result).toBeNull();
    expect(getServerPrompt.error).toEqual(expect.any(String));
  });

  it('refuses arguments of the wrong shape, and a server that does not exist', async () => {
    const tool = await client.expectError(CALL_TOOL, { id: localId, name: 'echo', arguments: ['hi'] });
    expect(tool.code).toBe(ErrorCode.BadUserInput);
    const prompt = await client.expectError(GET_PROMPT, { id: localId, name: 'greet', arguments: { name: 1 } });
    expect(prompt.code).toBe(ErrorCode.BadUserInput);
    const missing = await client.expectError(CAPABILITIES, { id: MISSING_ID });
    expect(missing.code).toBe(ErrorCode.NotFound);
  });

  it('runs each try of a server isolated by handle on an instance of its own, closed after', async () => {
    const first = await client.expectOk(CALL_TOOL, { id: counterId, name: 'count' });
    const second = await client.expectOk(CALL_TOOL, { id: counterId, name: 'count' });
    expect(first.callServerTool.result.content).toEqual([{ type: 'text', text: '1' }]);
    expect(second.callServerTool.result.content).toEqual([{ type: 'text', text: '1' }]);
    const { server } = await client.expectOk(RUNTIME, { id: counterId });
    expect(server.runtime).toEqual({ callCount: 2, handles: 0 });
    expect(tools.runtimes.runtimeOf(counterId)).toMatchObject({ handles: 0 });
  });
});
