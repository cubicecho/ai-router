import type { Server } from 'node:http';
import path from 'node:path';
import { ProtocolEra } from '@cubicecho/mcp-host';
import { BOTH_ERAS, type Client } from '@cubicecho/mcp-host/testing';
import { Client as SdkClient, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { eq } from 'drizzle-orm';
import express from 'express';
import { servers } from '../../server/db/tables/servers.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { sealEntries } from '../../server/secrets/secret-box.ts';
import { createToolsDoor, TOOLS_PATH, type ToolsDoor } from '../../server/tools/door.ts';
import { fixtureInstructions, NOTES_URI } from '../fixtures/fixture-tools.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, type TestDb } from '../helpers.ts';
import { FIXTURE_HEADER, type HttpFixture, startHttpFixture } from './fixture-http.ts';

const STDIO_FIXTURE = path.join(import.meta.dirname, '../fixtures/stdio-server.ts');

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

describe('a workspace’s /mcp/w/<workspace>', () => {
  const box = createTestBox();
  let db: TestDb;
  let fixture: HttpFixture;
  let door: ToolsDoor;
  let listening: Server;
  let base: string;
  let localId: string;
  let remoteId: string;

  beforeAll(async () => {
    db = await createTestDb();
    fixture = await startHttpFixture();
    const [alpha] = await db.insert(workspaces).values({ slug: 'alpha', name: 'Alpha' }).returning();
    const [beta] = await db.insert(workspaces).values({ slug: 'beta', name: 'Beta' }).returning();
    await db.insert(workspaces).values({ slug: 'empty', name: 'Empty' });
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
    remoteId = remote.id;
    await db.insert(workspaceServers).values([
      { workspaceId: alpha.id, serverId: local.id },
      { workspaceId: alpha.id, serverId: remote.id },
      { workspaceId: beta.id, serverId: other.id },
    ]);

    door = createToolsDoor({ db, box });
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

  it('answers 404 for a workspace that does not exist', async () => {
    const response = await fetch(`${base}/mcp/w/nowhere`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(response.status).toBe(404);
  });

  it('serves a 2025-era session only through the workspace it was opened through', async () => {
    const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp/w/alpha`));
    const client = new SdkClient({ name: 'door-test', version: '0.0.0' }, { versionNegotiation: { mode: 'legacy' } });
    await client.connect(transport);
    const listThrough = (slug: string) =>
      fetch(`${base}/mcp/w/${slug}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-session-id': transport.sessionId ?? '',
          'mcp-protocol-version': client.getNegotiatedProtocolVersion() ?? '',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
    const own = await listThrough('alpha');
    const other = await listThrough('beta');
    await own.body?.cancel();
    await client.close();
    expect(transport.sessionId).toBeDefined();
    expect(own.status).toBe(200);
    expect(other.status).toBe(404);
  });

  describe.each(BOTH_ERAS)('%s era', (era, connect) => {
    let client: Client;

    beforeEach(async () => {
      client = await connect({ fetch: (request) => fetch(request) }, { url: `${base}/mcp/w/alpha` });
    });
    afterEach(() => client.close());

    it('lists the workspace’s servers’ tools by server, and nothing else', async () => {
      const { tools } = await client.listTools();
      expect(tools.map(({ name }) => name).sort()).toEqual([
        'local__ask',
        'local__echo',
        'local__link',
        'local__names',
        'local__secret',
        'remote__ask',
        'remote__echo',
        'remote__link',
        'remote__names',
        'remote__secret',
      ]);
      expect(tools.find(({ name }) => name === 'local__echo')?.description).toBe('Echoes its text.');
    });

    it('calls each tool on the server that owns it', async () => {
      const local = await client.callTool({ name: 'local__echo', arguments: { text: 'hi' } });
      const remote = await client.callTool({ name: 'remote__echo', arguments: { text: 'hi' } });
      expect(textOf(local)).toBe('stdio: hi');
      expect(textOf(remote)).toBe('http: hi');
    });

    it('answers an array-output tool in the shape its listing gave this era', async () => {
      const isLegacy = era === ProtocolEra.Legacy;
      const { tools } = await client.listTools();
      const listed = tools.find(({ name }) => name === 'local__names')?.outputSchema;
      const result = await client.callTool({ name: 'local__names', arguments: {} });
      expect(listed?.type).toBe(isLegacy ? 'object' : 'array');
      expect(result.structuredContent).toEqual(isLegacy ? { result: ['stdio'] } : ['stdio']);
    });

    it('gives a command its env and a url server its headers, unsealed', async () => {
      const local = await client.callTool({ name: 'local__secret', arguments: {} });
      const remote = await client.callTool({ name: 'remote__secret', arguments: {} });
      expect(textOf(local)).toBe('from-env');
      expect(textOf(remote)).toBe('from-header');
    });

    it('refuses a tool of a server the workspace does not have', async () => {
      const result = await client.callTool({ name: 'other__echo', arguments: { text: 'hi' } });
      expect(result.isError).toBe(true);
    });

    it('offers another workspace only its own servers', async () => {
      const beta = await connect({ fetch: (request) => fetch(request) }, { url: `${base}/mcp/w/beta` });
      const { tools } = await beta.listTools();
      await beta.close();
      expect(tools.map(({ name }) => name).sort()).toEqual([
        'other__ask',
        'other__echo',
        'other__link',
        'other__names',
        'other__secret',
      ]);
    });

    it('declares prompts, resources and completions when the workspace’s servers do, and not otherwise', async () => {
      expect(client.getServerCapabilities()).toMatchObject({ tools: {}, prompts: {}, resources: {}, completions: {} });
      const empty = await connect({ fetch: (request) => fetch(request) }, { url: `${base}/mcp/w/empty` });
      const capabilities = empty.getServerCapabilities();
      await empty.close();
      expect(capabilities?.prompts).toBeUndefined();
      expect(capabilities?.resources).toBeUndefined();
      expect(capabilities?.completions).toBeUndefined();
    });

    it('merges the workspace’s servers’ instructions, a section each by name, verbatim', async () => {
      const instructions = client.getInstructions() ?? '';
      const sections = instructions.split(/^## /m).slice(1);
      expect(sections).toEqual([
        `local\n\n${fixtureInstructions('stdio')}\n\n`,
        `remote\n\n${fixtureInstructions('http')}`,
      ]);
      const empty = await connect({ fetch: (request) => fetch(request) }, { url: `${base}/mcp/w/empty` });
      const none = empty.getInstructions();
      await empty.close();
      expect(none).toBeUndefined();
    });

    it('lists the workspace’s servers’ prompts by server, and gets each from its server', async () => {
      const { prompts } = await client.listPrompts();
      expect(prompts.map(({ name }) => name).sort()).toEqual(['local__greet', 'remote__greet']);
      const local = await client.getPrompt({ name: 'local__greet', arguments: { name: 'Ada' } });
      const remote = await client.getPrompt({ name: 'remote__greet', arguments: { name: 'Ada' } });
      expect(local.messages[0]?.content).toEqual({ type: 'text', text: 'stdio greets Ada' });
      expect(remote.messages[0]?.content).toEqual({ type: 'text', text: 'http greets Ada' });
    });

    it('refuses a prompt or resource of a server the workspace does not have', async () => {
      await expect(client.getPrompt({ name: 'other__greet', arguments: { name: 'Ada' } })).rejects.toThrow(
        /no prompt other__greet/,
      );
      await expect(client.readResource({ uri: `other__${NOTES_URI}` })).rejects.toThrow(/no resource/);
    });

    it('lists the resources and templates by server, and reads each back from its server', async () => {
      const { resources } = await client.listResources();
      const { resourceTemplates } = await client.listResourceTemplates();
      expect(resources.map(({ uri }) => uri).sort()).toEqual([`local__${NOTES_URI}`, `remote__${NOTES_URI}`]);
      expect(resourceTemplates.map(({ uriTemplate }) => uriTemplate).sort()).toEqual([
        `local__${NOTES_URI}/{id}`,
        `remote__${NOTES_URI}/{id}`,
      ]);
      const notes = await client.readResource({ uri: `local__${NOTES_URI}` });
      const note = await client.readResource({ uri: `remote__${NOTES_URI}/7` });
      expect(notes.contents).toEqual([{ uri: `local__${NOTES_URI}`, text: 'stdio notes' }]);
      expect(note.contents).toEqual([{ uri: `remote__${NOTES_URI}/7`, text: 'http note 7' }]);
    });

    it('namespaces the resources a tool result links to or embeds, so they read back through the door', async () => {
      const result = await client.callTool({ name: 'remote__link', arguments: {} });
      const content = 'content' in result ? result.content : [];
      expect(content).toMatchObject([
        { type: 'resource_link', uri: `remote__${NOTES_URI}` },
        { type: 'resource', resource: { uri: `remote__${NOTES_URI}`, text: 'http notes' } },
      ]);
      const [link] = content;
      const read = await client.readResource({ uri: link?.type === 'resource_link' ? link.uri : '' });
      expect(read.contents).toMatchObject([{ text: 'http notes' }]);
    });

    it('completes a prompt’s argument on the server that owns the prompt, asked by its own name', async () => {
      const local = await client.complete({
        ref: { type: 'ref/prompt', name: 'local__greet' },
        argument: { name: 'name', value: 'A' },
      });
      const remote = await client.complete({
        ref: { type: 'ref/prompt', name: 'remote__greet' },
        argument: { name: 'name', value: 'G' },
      });
      expect(local.completion).toEqual({ values: ['stdio:Ada', 'stdio:Alan'], total: 2, hasMore: false });
      expect(remote.completion.values).toEqual(['http:Grace']);
    });

    it('completes a template’s variable on the server that owns the template, asked by its own URI', async () => {
      const result = await client.complete({
        ref: { type: 'ref/resource', uri: `remote__${NOTES_URI}/{id}` },
        argument: { name: 'id', value: '7' },
      });
      expect(result.completion.values).toEqual(['http:7', 'http:71']);
    });

    it('refuses to complete for a server the workspace does not have', async () => {
      await expect(
        client.complete({ ref: { type: 'ref/prompt', name: 'other__greet' }, argument: { name: 'name', value: 'A' } }),
      ).rejects.toThrow(/no prompt other__greet/);
      await expect(
        client.complete({
          ref: { type: 'ref/resource', uri: `other__${NOTES_URI}/{id}` },
          argument: { name: 'id', value: '' },
        }),
      ).rejects.toThrow(/no resource/);
    });

    it('leaves out a server turned off, its tools, prompts, resources and instructions, until it is on again', async () => {
      /**
       * Turns the remote server on or off.
       *
       * @param enabled - Whether it is on.
       */
      const turnRemote = async (enabled: boolean): Promise<void> => {
        await db.update(servers).set({ enabled }).where(eq(servers.id, remoteId));
      };
      await turnRemote(false);
      try {
        const off = await connect({ fetch: (request) => fetch(request) }, { url: `${base}/mcp/w/alpha` });
        const { tools } = await off.listTools();
        const { prompts } = await off.listPrompts();
        const { resources } = await off.listResources();
        const instructions = off.getInstructions() ?? '';
        const refused = await off.callTool({ name: 'remote__echo', arguments: { text: 'hi' } });
        await off.close();
        expect(tools.map(({ name }) => name).sort()).toEqual([
          'local__ask',
          'local__echo',
          'local__link',
          'local__names',
          'local__secret',
        ]);
        expect(prompts.map(({ name }) => name)).toEqual(['local__greet']);
        expect(resources.map(({ uri }) => uri)).toEqual([`local__${NOTES_URI}`]);
        expect(instructions).not.toContain('## remote');
        expect(refused.isError).toBe(true);
      } finally {
        await turnRemote(true);
      }
      const on = await client.callTool({ name: 'remote__echo', arguments: { text: 'again' } });
      expect(textOf(on)).toBe('http: again');
    });

    it('restarts a command once its row changes', async () => {
      /**
       * Stores the command's secret.
       *
       * @param value - The secret.
       */
      const setSecret = async (value: string): Promise<void> => {
        await db
          .update(servers)
          .set({ envSealed: sealEntries(box, { FIXTURE_SECRET: value }) })
          .where(eq(servers.id, localId));
      };
      await setSecret(`changed on the ${era} era`);
      const result = await client.callTool({ name: 'local__secret', arguments: {} });
      // The next era's tests read the secret the fixtures stored.
      await setSecret('from-env');
      expect(textOf(result)).toBe(`changed on the ${era} era`);
    });
  });
});
