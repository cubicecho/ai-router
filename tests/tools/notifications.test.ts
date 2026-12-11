import type { Server } from 'node:http';
import path from 'node:path';
import { MODERN_PROTOCOL_VERSION, ProtocolEra } from '@cubicecho/mcp-host';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import express from 'express';
import { servers } from '../../server/db/tables/servers.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { createToolsDoor, TOOLS_PATH, type ToolsDoor } from '../../server/tools/door.ts';
import { LEGACY_FLAG, NOTIFYING_LOGGER, NOTIFYING_URI } from '../fixtures/notifying-tools.ts';
import { createClient, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, type TestDb } from '../helpers.ts';

const NOTIFYING_SERVER = path.join(import.meta.dirname, '../fixtures/notifying-server.ts');
const STDIO_FIXTURE = path.join(import.meta.dirname, '../fixtures/stdio-server.ts');
/** How long a test waits for something it expects not to come. */
const QUIET_MS = 400;
/** How long a test waits for something it expects: a child to start, and its notification to come through. */
const HEARD = { timeout: 15_000, interval: 250 };
/** Longer than {@link HEARD}'s wait, with room for the rest of a test. */
const TEST_TIMEOUT_MS = 30_000;

/** What a client heard unasked. */
interface Heard {
  /** The lists it was told changed, in order. */
  lists: string[];
  /** The log lines it was sent. */
  logs: Array<{ level: string; logger?: string; data: unknown }>;
  /** The URIs it was told were updated. */
  updated: string[];
}

/** A client that records what it hears, pinned to one era. */
interface HearingClient {
  client: Client;
  heard: Heard;
  /**
   * Starts hearing list changes and the updates of some resources: a listen stream on 2026-07-28, subscriptions in a
   * 2025-era session (whose list changes come unasked).
   */
  hear(uris?: string[]): Promise<void>;
  /** Stops hearing one resource's updates. */
  stopHearing(uri: string): Promise<void>;
}

/**
 * Connects a client that records what it hears.
 *
 * @param url - The door.
 * @param era - The era it is pinned to.
 * @returns The client.
 */
async function connectHearing(url: string, era: ProtocolEra): Promise<HearingClient> {
  const heard: Heard = { lists: [], logs: [], updated: [] };
  const client = new Client(
    { name: 'notifications-test', version: '0.0.0' },
    { versionNegotiation: { mode: era === ProtocolEra.Modern ? { pin: MODERN_PROTOCOL_VERSION } : 'legacy' } },
  );
  client.setNotificationHandler('notifications/tools/list_changed', () => {
    heard.lists.push('tools');
  });
  client.setNotificationHandler('notifications/prompts/list_changed', () => {
    heard.lists.push('prompts');
  });
  client.setNotificationHandler('notifications/resources/list_changed', () => {
    heard.lists.push('resources');
  });
  client.setNotificationHandler('notifications/message', ({ params }) => {
    heard.logs.push(params);
  });
  client.setNotificationHandler('notifications/resources/updated', ({ params }) => {
    heard.updated.push(params.uri);
  });
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  const streams: Array<{ close: () => Promise<void> }> = [];
  let held: string[] = [];
  const hear = async (uris: string[] = []): Promise<void> => {
    held = uris;
    if (era === ProtocolEra.Modern) {
      const lists = { toolsListChanged: true, promptsListChanged: true, resourcesListChanged: true };
      streams.push(await client.listen({ ...lists, ...(uris.length > 0 ? { resourceSubscriptions: uris } : {}) }));
      return;
    }
    await Promise.all(uris.map((uri) => client.subscribeResource({ uri })));
  };
  return {
    client,
    heard,
    hear,
    stopHearing: async (uri) => {
      if (era === ProtocolEra.Legacy) {
        await client.unsubscribeResource({ uri });
        return;
      }
      await Promise.all(streams.splice(0).map((stream) => stream.close()));
      await hear(held.filter((kept) => kept !== uri));
    },
  };
}

/**
 * Waits out a moment in which something must not arrive.
 *
 * @returns When it has passed.
 */
const quiet = () => new Promise((resolve) => setTimeout(resolve, QUIET_MS));

describe('what /mcp/w/<workspace> tells its clients unasked', { timeout: TEST_TIMEOUT_MS }, () => {
  const box = createTestBox();
  let db: TestDb;
  let door: ToolsDoor;
  let graphql: TestClient;
  let listening: Server;
  let base: string;
  let gammaId: string;
  let extraId: string;

  beforeAll(async () => {
    db = await createTestDb();
    const [alpha, beta, gamma] = await db
      .insert(workspaces)
      .values([
        { slug: 'alpha', name: 'Alpha' },
        { slug: 'beta', name: 'Beta' },
        { slug: 'gamma', name: 'Gamma' },
      ])
      .returning();
    const [modern, legacy, plain, extra] = await db
      .insert(servers)
      .values([
        { name: 'modern', kind: 'command', command: process.execPath, args: [NOTIFYING_SERVER] },
        { name: 'legacy', kind: 'command', command: process.execPath, args: [NOTIFYING_SERVER, LEGACY_FLAG] },
        { name: 'plain', kind: 'command', command: process.execPath, args: [STDIO_FIXTURE] },
        { name: 'extra', kind: 'command', command: process.execPath, args: [STDIO_FIXTURE] },
      ])
      .returning();
    const isMissing =
      alpha === undefined ||
      beta === undefined ||
      gamma === undefined ||
      modern === undefined ||
      legacy === undefined ||
      plain === undefined ||
      extra === undefined;
    if (isMissing) {
      throw new Error('The fixtures were not inserted.');
    }
    gammaId = gamma.id;
    extraId = extra.id;
    await db.insert(workspaceServers).values([
      { workspaceId: alpha.id, serverId: modern.id },
      { workspaceId: alpha.id, serverId: legacy.id },
      { workspaceId: beta.id, serverId: plain.id },
      { workspaceId: gamma.id, serverId: plain.id },
    ]);
    door = createToolsDoor({ db, box });
    graphql = createClient(db, box, undefined, undefined, door);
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
    await closeTestDb(db);
  });

  describe.each([ProtocolEra.Modern, ProtocolEra.Legacy])('%s era', (era) => {
    const clients: Client[] = [];

    /**
     * Connects to a workspace's door, closed after the test.
     *
     * @param slug - The workspace.
     * @returns The client.
     */
    const connectTo = async (slug: string): Promise<HearingClient> => {
      const connected = await connectHearing(`${base}/mcp/w/${slug}`, era);
      clients.push(connected.client);
      return connected;
    };

    afterEach(async () => {
      await Promise.all(clients.splice(0).map((client) => client.close()));
    });

    it('declares that its lists change, and subscriptions and logging only where a server does', async () => {
      const alpha = await connectTo('alpha');
      const beta = await connectTo('beta');
      expect(alpha.client.getServerCapabilities()).toMatchObject({
        tools: { listChanged: true },
        prompts: { listChanged: true },
        resources: { listChanged: true, subscribe: true },
        logging: {},
      });
      expect(beta.client.getServerCapabilities()?.resources).toEqual({ listChanged: true });
      expect(beta.client.getServerCapabilities()?.logging).toBeUndefined();
    });

    it.each([
      ['modern', 'tools', 'add_tool'],
      ['modern', 'prompts', 'add_prompt'],
      ['modern', 'resources', 'add_resource'],
      ['legacy', 'tools', 'add_tool'],
      ['legacy', 'prompts', 'add_prompt'],
      ['legacy', 'resources', 'add_resource'],
    ])('tells its clients when %s’s %s change, and no other workspace’s', async (server, list, tool) => {
      const alpha = await connectTo('alpha');
      const beta = await connectTo('beta');
      await alpha.hear();
      await beta.hear();
      await vi.waitFor(async () => {
        await alpha.client.callTool({ name: `${server}__${tool}`, arguments: {} });
        expect(alpha.heard.lists).toContain(list);
      }, HEARD);
      await quiet();
      expect(beta.heard.lists).toEqual([]);
    });

    it('lists what changed once it is told', async () => {
      const alpha = await connectTo('alpha');
      await alpha.hear();
      const added = await alpha.client.callTool({ name: 'modern__add_tool', arguments: {} });
      const [first] = 'content' in added ? added.content : [];
      const name = `modern__${first?.type === 'text' ? first.text : ''}`;
      await vi.waitFor(() => expect(alpha.heard.lists).toContain('tools'), HEARD);
      const { tools } = await alpha.client.listTools();
      expect(tools.map((tool) => tool.name)).toContain(name);
    });

    it('tells a workspace’s clients when a server is switched on or off for it, or changes', async () => {
      const gamma = await connectTo('gamma');
      await gamma.hear();
      // A 2025-era client hears on the stream it opens just after connecting: wait until it hears at all.
      await vi.waitFor(() => {
        door.signals.rowsChanged({ workspaceIds: [gammaId] });
        expect(gamma.heard.lists).toContain('tools');
      }, HEARD);
      gamma.heard.lists.length = 0;
      await graphql.expectOk(
        'mutation ($w: UUID!, $s: UUID!) { createWorkspaceServers(values: [{ workspaceId: $w, serverId: $s }]) { serverId } }',
        { w: gammaId, s: extraId },
      );
      await vi.waitFor(() => expect(gamma.heard.lists).toContain('tools'), HEARD);
      const on = await gamma.client.listTools();
      gamma.heard.lists.length = 0;
      await graphql.expectOk(
        'mutation ($id: UUID!, $args: JSON) { updateServer(where: { id: { eq: $id } }, set: { args: $args }) { id } }',
        { id: extraId, args: [STDIO_FIXTURE] },
      );
      await vi.waitFor(() => expect(gamma.heard.lists).toContain('tools'), HEARD);
      gamma.heard.lists.length = 0;
      await graphql.expectOk(
        'mutation ($w: UUID!, $s: UUID!) { deleteWorkspaceServers(where: { workspaceId: { eq: $w }, serverId: { eq: $s } }) { serverId } }',
        { w: gammaId, s: extraId },
      );
      await vi.waitFor(() => expect(gamma.heard.lists).toContain('tools'), HEARD);
      const off = await gamma.client.listTools();
      expect(on.tools.map(({ name }) => name)).toContain('extra__echo');
      expect(off.tools.map(({ name }) => name)).not.toContain('extra__echo');
    });

    it.each(['modern', 'legacy'])(
      'relays an update of %s’s resource to the clients that subscribed, by its namespaced URI',
      async (server) => {
        const uri = `${server}__${NOTIFYING_URI}`;
        const subscribed = await connectTo('alpha');
        const other = await connectTo('alpha');
        await subscribed.hear([uri]);
        await other.hear();
        await vi.waitFor(async () => {
          await subscribed.client.callTool({ name: `${server}__touch`, arguments: {} });
          expect(subscribed.heard.updated).toContain(uri);
        }, HEARD);
        await quiet();
        expect(other.heard.updated).toEqual([]);
      },
    );

    it.each(['modern', 'legacy'])('stops relaying %s’s updates once the client unsubscribes', async (server) => {
      const uri = `${server}__${NOTIFYING_URI}`;
      const { client, heard, hear, stopHearing } = await connectTo('alpha');
      await hear([uri]);
      await vi.waitFor(async () => {
        await client.callTool({ name: `${server}__touch`, arguments: {} });
        expect(heard.updated).toContain(uri);
      }, HEARD);
      await stopHearing(uri);
      await quiet();
      heard.updated.length = 0;
      await client.callTool({ name: `${server}__touch`, arguments: {} });
      await quiet();
      expect(heard.updated).toEqual([]);
    });
  });

  // Log lines go only to a 2025-era client: a 2026-07-28 one has no session to send them on.
  describe('a 2025-era client’s log', () => {
    let hearing: HearingClient;

    beforeEach(async () => {
      hearing = await connectHearing(`${base}/mcp/w/alpha`, ProtocolEra.Legacy);
    });
    afterEach(() => hearing.client.close());

    it.each(['modern', 'legacy'])('hears %s’s lines, its logger named by the server', async (server) => {
      const { client, heard } = hearing;
      await vi.waitFor(async () => {
        await client.callTool({ name: `${server}__log`, arguments: { level: 'info', text: 'hello' } });
        expect(heard.logs).toContainEqual({ level: 'info', logger: `${server}__${NOTIFYING_LOGGER}`, data: 'hello' });
      }, HEARD);
    });

    it('hears only the lines at or above the level it set', async () => {
      const { client, heard } = hearing;
      await client.setLoggingLevel('warning');
      await vi.waitFor(async () => {
        await client.callTool({ name: 'legacy__log', arguments: { level: 'info', text: 'below' } });
        await client.callTool({ name: 'legacy__log', arguments: { level: 'error', text: 'above' } });
        expect(heard.logs.map(({ data }) => data)).toContain('above');
      }, HEARD);
      expect(heard.logs.map(({ data }) => data)).not.toContain('below');
    });

    it('is told nothing of another workspace’s servers', async () => {
      const beta = await connectHearing(`${base}/mcp/w/beta`, ProtocolEra.Legacy);
      await vi.waitFor(async () => {
        await hearing.client.callTool({ name: 'legacy__log', arguments: { level: 'error', text: 'alpha only' } });
        expect(hearing.heard.logs.map(({ data }) => data)).toContain('alpha only');
      }, HEARD);
      await quiet();
      await beta.client.close();
      expect(beta.heard.logs).toEqual([]);
    });
  });
});
