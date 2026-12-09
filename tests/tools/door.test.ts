import type { Server } from 'node:http';
import path from 'node:path';
import { BOTH_ERAS, type Client } from '@cubicecho/mcp-host/testing';
import { eq } from 'drizzle-orm';
import express from 'express';
import { servers } from '../../server/db/tables/servers.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { sealEntries } from '../../server/secrets/secret-box.ts';
import { createToolsDoor, type ExtraTools, type ToolsDoor } from '../../server/tools/door.ts';
import { WORKSPACE_DOORS_PATH } from '../../server/workspaces/doors.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, type TestDb } from '../helpers.ts';
import { FIXTURE_HEADER, type HttpFixture, startHttpFixture } from './fixture-http.ts';

const STDIO_FIXTURE = path.join(import.meta.dirname, '../fixtures/stdio-server.ts');

/** The tasks' stand-in: one tool, answering with what it was asked. */
const extraTools: ExtraTools = {
  list: async () => [
    {
      name: 'start_task',
      description: 'Starts a task.',
      inputSchema: { type: 'object', properties: { message: { type: 'string' } } },
    },
  ],
  call: async (workspaceSlug, name, args) => ({
    content: [{ type: 'text', text: `${workspaceSlug} ${name} ${JSON.stringify(args)}` }],
  }),
};

/**
 * Reads a result's first text block.
 *
 * @param result - A `tools/call` result.
 * @returns Its text.
 */
function textOf(result: Awaited<ReturnType<Client['callTool']>>): string {
  const [first] = 'content' in result ? result.content : [];
  return first?.type === 'text' ? first.text : '';
}

describe('a workspace’s /mcp', () => {
  const box = createTestBox();
  let db: TestDb;
  let fixture: HttpFixture;
  let door: ToolsDoor;
  let listening: Server;
  let base: string;
  let localId: string;

  beforeAll(async () => {
    db = await createTestDb();
    fixture = await startHttpFixture();
    const [alpha] = await db.insert(workspaces).values({ slug: 'alpha', name: 'Alpha' }).returning();
    const [beta] = await db.insert(workspaces).values({ slug: 'beta', name: 'Beta' }).returning();
    const [local] = await db
      .insert(servers)
      .values({
        name: 'local',
        kind: 'command',
        command: process.execPath,
        args: [STDIO_FIXTURE],
        envSealed: sealEntries(box, { FIXTURE_SECRET: 'from-env' }),
      })
      .returning();
    const [remote] = await db
      .insert(servers)
      .values({
        name: 'remote',
        kind: 'url',
        url: fixture.url,
        headersSealed: sealEntries(box, { [FIXTURE_HEADER]: 'from-header' }),
      })
      .returning();
    const [other] = await db.insert(servers).values({ name: 'other', kind: 'url', url: fixture.url }).returning();
    if (
      alpha === undefined ||
      beta === undefined ||
      local === undefined ||
      remote === undefined ||
      other === undefined
    ) {
      throw new Error('The fixtures were not inserted.');
    }
    localId = local.id;
    await db.insert(workspaceServers).values([
      { workspaceId: alpha.id, serverId: local.id },
      { workspaceId: alpha.id, serverId: remote.id },
      { workspaceId: beta.id, serverId: other.id },
    ]);

    door = createToolsDoor({ db, box, extraTools });
    const app = express();
    app.use(`${WORKSPACE_DOORS_PATH}/mcp`, door);
    listening = await new Promise((resolve) => {
      const server = app.listen(0, '127.0.0.1', () => resolve(server));
    });
    base = `http://127.0.0.1:${portOf(listening)}`;
  });

  afterAll(async () => {
    await door.close();
    listening.closeAllConnections();
    await new Promise((resolve) => listening.close(resolve));
    await fixture.close();
    await closeTestDb(db);
  });

  it('answers 404 for a workspace that does not exist', async () => {
    const response = await fetch(`${base}/s/nowhere/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(response.status).toBe(404);
  });

  describe.each(BOTH_ERAS)('%s era', (_era, connect) => {
    let client: Client;

    beforeEach(async () => {
      client = await connect({ fetch: (request) => fetch(request) }, { url: `${base}/s/alpha/mcp` });
    });
    afterEach(() => client.close());

    it('lists the workspace’s servers’ tools by server, then the extra tools', async () => {
      const { tools } = await client.listTools();
      expect(tools.map(({ name }) => name).sort()).toEqual([
        'local__echo',
        'local__secret',
        'remote__echo',
        'remote__secret',
        'start_task',
      ]);
      expect(tools.find(({ name }) => name === 'local__echo')?.description).toBe('Echoes its text.');
    });

    it('calls each tool on the server that owns it', async () => {
      const local = await client.callTool({ name: 'local__echo', arguments: { text: 'hi' } });
      const remote = await client.callTool({ name: 'remote__echo', arguments: { text: 'hi' } });
      expect(textOf(local)).toBe('stdio: hi');
      expect(textOf(remote)).toBe('http: hi');
    });

    it('gives a command its env and a url server its headers, unsealed', async () => {
      const local = await client.callTool({ name: 'local__secret', arguments: {} });
      const remote = await client.callTool({ name: 'remote__secret', arguments: {} });
      expect(textOf(local)).toBe('from-env');
      expect(textOf(remote)).toBe('from-header');
    });

    it('calls an extra tool through the hook, naming the workspace', async () => {
      const result = await client.callTool({ name: 'start_task', arguments: { message: 'go' } });
      expect(textOf(result)).toBe('alpha start_task {"message":"go"}');
    });

    it('refuses a tool of a server the workspace does not have', async () => {
      const result = await client.callTool({ name: 'other__echo', arguments: { text: 'hi' } });
      expect(result.isError).toBe(true);
    });
  });

  it('offers another workspace only its own servers', async () => {
    const [, connect] = BOTH_ERAS[0];
    const client = await connect({ fetch: (request) => fetch(request) }, { url: `${base}/s/beta/mcp` });
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.map(({ name }) => name).sort()).toEqual(['other__echo', 'other__secret', 'start_task']);
  });

  it('restarts a command once its row changes', async () => {
    await db
      .update(servers)
      .set({ envSealed: sealEntries(box, { FIXTURE_SECRET: 'changed' }) })
      .where(eq(servers.id, localId));
    const [, connect] = BOTH_ERAS[0];
    const client = await connect({ fetch: (request) => fetch(request) }, { url: `${base}/s/alpha/mcp` });
    const result = await client.callTool({ name: 'local__secret', arguments: {} });
    await client.close();
    expect(textOf(result)).toBe('changed');
  });
});
