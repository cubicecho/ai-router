import type { Server } from 'node:http';
import path from 'node:path';
import { BOTH_ERAS, type Client } from '@cubicecho/mcp-host/testing';
import { eq } from 'drizzle-orm';
import express from 'express';
import { servers } from '../../server/db/tables/servers.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { createToolsDoor, TOOLS_PATH, type ToolsDoor } from '../../server/tools/door.ts';
import {
  CALL_TOOL,
  LOAD_TOOLS,
  LOADER_INSTRUCTIONS,
  SEARCH_TOOLS,
  toolNamed,
} from '../../server/tools/loader-offer.ts';
import { ToolMode } from '../../server/workspaces/vocabulary.ts';
import { fixtureInstructions } from '../fixtures/fixture-tools.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, type TestDb } from '../helpers.ts';
import { type HttpFixture, startHttpFixture } from './fixture-http.ts';

const STDIO_FIXTURE = path.join(import.meta.dirname, '../fixtures/stdio-server.ts');

/**
 * Reads a result's text blocks, joined.
 *
 * @param result - A `tools/call` result.
 * @returns Its text.
 */
function textOf(result: Awaited<ReturnType<Client['callTool']>>): string {
  const content = 'content' in result ? result.content : [];
  return content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
}

describe('a workspace’s /mcp/w/<workspace> in loader mode', () => {
  let db: TestDb;
  let fixture: HttpFixture;
  let door: ToolsDoor;
  let listening: Server;
  let base: string;
  let workspaceId: string;

  beforeAll(async () => {
    db = await createTestDb();
    fixture = await startHttpFixture();
    const [workspace] = await db
      .insert(workspaces)
      .values({ slug: 'alpha', name: 'Alpha', toolMode: ToolMode.Loader })
      .returning();
    const [local] = await db
      .insert(servers)
      .values({ name: 'local', kind: 'command', command: process.execPath, args: [STDIO_FIXTURE] })
      .returning();
    const [remote] = await db.insert(servers).values({ name: 'remote', kind: 'url', url: fixture.url }).returning();
    if (workspace === undefined || local === undefined || remote === undefined) {
      throw new Error('The fixtures were not inserted.');
    }
    workspaceId = workspace.id;
    await db.insert(workspaceServers).values([
      { workspaceId, serverId: local.id },
      { workspaceId, serverId: remote.id },
    ]);
    door = createToolsDoor({ db, box: createTestBox() });
    const app = express();
    app.use(TOOLS_PATH, door);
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

  describe.each(BOTH_ERAS)('%s era', (_era, connect) => {
    let client: Client;

    beforeEach(async () => {
      client = await connect({ fetch: (request) => fetch(request) }, { url: `${base}/mcp/w/alpha` });
    });
    afterEach(() => client.close());

    it('lists only search_tools, load_tools and call_tool', async () => {
      const { tools } = await client.listTools();
      expect(tools.map(({ name }) => name)).toEqual([SEARCH_TOOLS, LOAD_TOOLS, CALL_TOOL]);
      // Kept out of Claude Code's tool search, which would otherwise cost a round trip to reach call_tool.
      expect(tools.every((tool) => tool._meta?.['anthropic/alwaysLoad'] === true)).toBe(true);
    });

    it('tells the client to search first, ahead of its servers’ own instructions', () => {
      const instructions = client.getInstructions() ?? '';
      expect(instructions.startsWith(LOADER_INSTRUCTIONS)).toBe(true);
      expect(instructions).toContain(fixtureInstructions('stdio'));
    });

    it('finds tools by what a task is about, best first, with a clear winner’s definition', async () => {
      const result = await client.callTool({ name: SEARCH_TOOLS, arguments: { query: 'what colour should it be' } });
      const text = textOf(result);
      expect(text.split('\n')[0]).toMatch(/^(local|remote)__ask: /);
      expect(result.isError).toBeFalsy();
      const ties = await client.callTool({ name: SEARCH_TOOLS, arguments: { query: 'echo' } });
      expect(textOf(ties)).not.toContain('Loaded');
    });

    it('gives every match its definition at full detail, and names only at name detail', async () => {
      const result = await client.callTool({ name: SEARCH_TOOLS, arguments: { query: 'echo text', detail: 'full' } });
      const text = textOf(result);
      expect(text).toContain('Loaded');
      expect(text).toContain('"name":"local__echo"');
      expect(text).toContain('"name":"remote__echo"');
      const names = textOf(await client.callTool({ name: SEARCH_TOOLS, arguments: { query: 'echo', detail: 'name' } }));
      expect(names.split('\n').sort()).toEqual(['local__echo', 'remote__echo']);
    });

    it('names the workspace’s servers and their first tools in search_tools’s description', async () => {
      const { tools } = await client.listTools();
      const description = tools.find(({ name }) => name === SEARCH_TOOLS)?.description ?? '';
      expect(description).toMatch(
        /local \(5: local__echo, local__secret, local__names, local__link, …\); remote \(5: /,
      );
    });

    it('loads tools by name, and names those that are no tool', async () => {
      const result = await client.callTool({ name: LOAD_TOOLS, arguments: { names: ['local__echo', 'nowhere__x'] } });
      const text = textOf(result);
      expect(text).toMatch(/"name":"local__echo".*"inputSchema":\{.*"text"/);
      expect(text).toContain('No such tool: nowhere__x');
    });

    it('calls a tool by name through call_tool, on the server that owns it', async () => {
      const local = await client.callTool({
        name: CALL_TOOL,
        arguments: { name: 'local__echo', arguments: { text: 'hi' } },
      });
      const remote = await client.callTool({
        name: CALL_TOOL,
        arguments: { name: 'remote__echo', arguments: { text: 'hi' } },
      });
      expect(textOf(local)).toBe('stdio: hi');
      expect(textOf(remote)).toBe('http: hi');
    });

    it('refuses a tool called by its own name, and pointless arguments', async () => {
      const direct = await client.callTool({ name: 'local__echo', arguments: { text: 'hi' } });
      const empty = await client.callTool({ name: SEARCH_TOOLS, arguments: { query: '' } });
      expect(direct.isError).toBe(true);
      expect(textOf(direct)).toContain(SEARCH_TOOLS);
      expect(empty.isError).toBe(true);
    });
  });

  it('lists every tool again once the workspace is back in list mode', async () => {
    await db.update(workspaces).set({ toolMode: ToolMode.List }).where(eq(workspaces.id, workspaceId));
    const [, connect] = BOTH_ERAS[0];
    const client = await connect({ fetch: (request) => fetch(request) }, { url: `${base}/mcp/w/alpha` });
    const { tools } = await client.listTools();
    await client.close();
    await db.update(workspaces).set({ toolMode: ToolMode.Loader }).where(eq(workspaces.id, workspaceId));
    expect(tools.map(({ name }) => name)).toContain('local__echo');
    expect(tools.map(({ name }) => name)).not.toContain(SEARCH_TOOLS);
  });
});

describe('toolNamed', () => {
  const tools = ['billing__refund_invoice', 'billing__echo', 'ops__echo'].map((name) => ({
    name,
    inputSchema: { type: 'object' as const },
  }));

  it('finds a tool by its full name', () => {
    expect(toolNamed(tools, 'ops__echo')?.name).toBe('ops__echo');
  });

  it('finds a tool by its bare name when one server alone has it', () => {
    expect(toolNamed(tools, 'refund_invoice')?.name).toBe('billing__refund_invoice');
  });

  it('finds nothing for a bare name two servers share, or no tool has', () => {
    expect(toolNamed(tools, 'echo')).toBeUndefined();
    expect(toolNamed(tools, 'nowhere')).toBeUndefined();
  });
});
