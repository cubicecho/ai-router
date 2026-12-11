import type { Server } from 'node:http';
import path from 'node:path';
import { BOTH_ERAS, type Client } from '@cubicecho/mcp-host/testing';
import { and, eq } from 'drizzle-orm';
import express from 'express';
import { servers } from '../../server/db/tables/servers.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { sealEntries } from '../../server/secrets/secret-box.ts';
import { createToolsDoor, TOOLS_PATH, type ToolsDoor } from '../../server/tools/door.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, type TestDb } from '../helpers.ts';
import { FIXTURE_HEADER, type HttpFixture, startHttpFixture } from './fixture-http.ts';

const STDIO_FIXTURE = path.join(import.meta.dirname, '../fixtures/stdio-server.ts');
/** A url nothing answers at. */
const DEAD_URL = 'http://127.0.0.1:9/mcp';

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

describe('a workspace’s overrides of its servers', () => {
  const box = createTestBox();
  let db: TestDb;
  let fixture: HttpFixture;
  let door: ToolsDoor;
  let listening: Server;
  let base: string;
  let alphaId: string;
  let localId: string;

  beforeAll(async () => {
    db = await createTestDb();
    fixture = await startHttpFixture();
    const [alpha] = await db.insert(workspaces).values({ slug: 'alpha', name: 'Alpha' }).returning();
    const [beta] = await db.insert(workspaces).values({ slug: 'beta', name: 'Beta' }).returning();
    const [local, remote, argued, moved, off] = await db
      .insert(servers)
      .values([
        {
          name: 'local',
          kind: 'command',
          command: process.execPath,
          args: [STDIO_FIXTURE],
          envSealed: sealEntries(box, { FIXTURE_SECRET: 'from-env', OTHER: 'kept' }),
        },
        {
          name: 'remote',
          kind: 'url',
          url: fixture.url,
          headersSealed: sealEntries(box, { [FIXTURE_HEADER]: 'from-header' }),
        },
        { name: 'argued', kind: 'command', command: process.execPath, args: ['-e', 'process.exit(1)'] },
        { name: 'moved', kind: 'url', url: DEAD_URL },
        { name: 'off', kind: 'url', url: fixture.url, enabled: false },
      ])
      .returning();
    if (
      alpha === undefined ||
      beta === undefined ||
      local === undefined ||
      remote === undefined ||
      argued === undefined ||
      moved === undefined ||
      off === undefined
    ) {
      throw new Error('The fixtures were not inserted.');
    }
    alphaId = alpha.id;
    localId = local.id;
    await db.insert(workspaceServers).values([
      { workspaceId: alpha.id, serverId: local.id, envSealed: sealEntries(box, { FIXTURE_SECRET: 'alpha-env' }) },
      {
        workspaceId: alpha.id,
        serverId: remote.id,
        headersSealed: sealEntries(box, { [FIXTURE_HEADER]: 'alpha-header' }),
      },
      { workspaceId: alpha.id, serverId: argued.id, args: [STDIO_FIXTURE] },
      { workspaceId: alpha.id, serverId: moved.id, url: fixture.url },
      {
        workspaceId: alpha.id,
        serverId: off.id,
        headersSealed: sealEntries(box, { [FIXTURE_HEADER]: 'alpha-header' }),
      },
      { workspaceId: beta.id, serverId: local.id },
      { workspaceId: beta.id, serverId: remote.id },
      { workspaceId: beta.id, serverId: argued.id },
      { workspaceId: beta.id, serverId: moved.id },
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

  describe.each(BOTH_ERAS)('%s era', (era, connect) => {
    let alpha: Client;
    let beta: Client;

    beforeEach(async () => {
      alpha = await connect({ fetch: (request) => fetch(request) }, { url: `${base}/mcp/w/alpha` });
      beta = await connect({ fetch: (request) => fetch(request) }, { url: `${base}/mcp/w/beta` });
    });
    afterEach(async () => {
      await alpha.close();
      await beta.close();
    });

    it('gives the overriding workspace its env, and another workspace the server’s', async () => {
      const own = await alpha.callTool({ name: 'local__secret', arguments: {} });
      const shared = await beta.callTool({ name: 'local__secret', arguments: {} });
      expect(textOf(own)).toBe('alpha-env');
      expect(textOf(shared)).toBe('from-env');
    });

    it('sends the overriding workspace’s headers, and another workspace the server’s', async () => {
      const own = await alpha.callTool({ name: 'remote__secret', arguments: {} });
      const shared = await beta.callTool({ name: 'remote__secret', arguments: {} });
      expect(textOf(own)).toBe('alpha-header');
      expect(textOf(shared)).toBe('from-header');
    });

    it('runs a server with the workspace’s args and url in place of its own', async () => {
      const { tools: alphaTools } = await alpha.listTools();
      const { tools: betaTools } = await beta.listTools();
      const argued = await alpha.callTool({ name: 'argued__echo', arguments: { text: 'hi' } });
      const moved = await alpha.callTool({ name: 'moved__echo', arguments: { text: 'hi' } });
      expect(alphaTools.map(({ name }) => name)).toEqual(expect.arrayContaining(['argued__echo', 'moved__echo']));
      expect(betaTools.map(({ name }) => name)).not.toContain('argued__echo');
      expect(betaTools.map(({ name }) => name)).not.toContain('moved__echo');
      expect(textOf(argued)).toBe('stdio: hi');
      expect(textOf(moved)).toBe('http: hi');
    });

    it('leaves a server turned off out of the workspace, overrides or not', async () => {
      const { tools } = await alpha.listTools();
      expect(tools.map(({ name }) => name).filter((name) => name.startsWith('off__'))).toEqual([]);
    });

    it('records a call on a workspace’s own instance in its server’s activity', async () => {
      const before = door.activity.list(localId).length;
      await alpha.callTool({ name: 'local__echo', arguments: { text: 'logged' } });
      await vi.waitFor(() => expect(door.activity.list(localId).length).toBe(before + 1));
    });

    it('counts calls on a workspace’s own instance under its server, and restarts it with the server', async () => {
      const before = door.runtimes.runtimeOf(localId).callCount;
      await alpha.callTool({ name: 'local__echo', arguments: { text: 'hi' } });
      expect(door.runtimes.runtimeOf(localId).callCount).toBe(before + 1);
      await door.runtimes.restart(localId);
      const again = await alpha.callTool({ name: 'local__secret', arguments: {} });
      expect(textOf(again)).toBe('alpha-env');
    });

    it('redials a workspace’s own instance once its overrides change', async () => {
      const link = and(eq(workspaceServers.workspaceId, alphaId), eq(workspaceServers.serverId, localId));
      const changed = `changed-${era}`;
      await db
        .update(workspaceServers)
        .set({ envSealed: sealEntries(box, { FIXTURE_SECRET: changed }) })
        .where(link);
      const result = await alpha.callTool({ name: 'local__secret', arguments: {} });
      await db
        .update(workspaceServers)
        .set({ envSealed: sealEntries(box, { FIXTURE_SECRET: 'alpha-env' }) })
        .where(link);
      expect(textOf(result)).toBe(changed);
    });
  });
});
