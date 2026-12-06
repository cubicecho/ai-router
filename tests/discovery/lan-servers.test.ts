import type { DiscoveredServer } from '@cubicecho/mcp-discovery';
import { type LanServer, type ServerWatchHandlers, toMcpEndpoint } from '@cubicecho/mcp-discovery/mdns';
import { describe, expect, it, vi } from 'vitest';
import type { SnapshotServer } from '../../server/db/snapshot.ts';
import { createLanServers, idleLanServers } from '../../server/discovery/lan-servers.ts';
import { TRANSPORT_STDIO, TRANSPORT_STREAMABLE_HTTP } from '../../server/tools/shapes.ts';

/** The router's own mDNS name in these tests. */
const OWN_NAME = 'AI Router on box';

/** The port the router listens on in these tests. */
const OWN_PORT = 4000;

/** A router server, as the list compares found servers with. */
type KnownServer = Pick<SnapshotServer, 'name' | 'transport'>;

/** What a found endpoint is announced with. */
interface Announced {
  host?: string;
  address?: string;
  port?: number;
  path?: string;
  headers?: string[];
}

/**
 * An endpoint another host announces, as `watchServers` reports it.
 *
 * @param instance - Its mDNS instance name.
 * @param serverInfo - What it says it is, or null when it answered 401.
 * @param announced - Its host, address, port, path and required headers.
 * @returns The found server.
 */
function lanServer(
  instance: string,
  serverInfo: DiscoveredServer['serverInfo'] | null,
  announced: Announced = {},
): LanServer {
  const { host = 'nas.local', address = '192.168.1.20', port = 3000, path = '/mcp', headers = [] } = announced;
  const endpoint = toMcpEndpoint({
    name: instance,
    host,
    port,
    addresses: [address],
    txt: { txtvers: '2', path, ...(headers.length > 0 ? { headers: headers.join(',') } : {}) },
  });
  const discovered: DiscoveredServer | null =
    serverInfo === null
      ? null
      : {
          url: endpoint.url,
          method: 'server/discover',
          protocolVersions: ['2026-07-28'],
          serverInfo,
          capabilities: {},
          instructions: null,
          ttlMs: null,
        };
  return {
    key: instance,
    endpoint,
    discovered,
    connection: { url: endpoint.url, requiredHeaders: endpoint.txt.requiredHeaders },
  };
}

/** A LAN watch over a fake network, with the switch and the router's servers under the test's control. */
function setup() {
  const state = { wanted: true, servers: [] as KnownServer[] };
  let handlers: ServerWatchHandlers | undefined;
  const stop = vi.fn(async () => undefined);
  const watch = vi.fn(async (given: ServerWatchHandlers) => {
    handlers = given;
    return { stop };
  });
  const log = vi.fn();
  const lan = createLanServers({
    isWanted: () => state.wanted,
    ownInstanceNames: () => [OWN_NAME],
    ownPort: () => OWN_PORT,
    servers: () => state.servers,
    log,
    watch,
  });
  const announce = (server: LanServer) => handlers?.onUp(server);
  const leave = (server: LanServer) => handlers?.onDown?.(server);
  return { lan, state, watch, stop, log, announce, leave };
}

const SKILLS_URL = 'http://192.168.1.20:3000/mcp';

const skills = lanServer(
  'MCP Skills on nas',
  { name: 'skills', version: '1.0.0', title: 'Skills' },
  { headers: ['Authorization'] },
);

describe('createLanServers', () => {
  it('offers a found server with a free name and the headers a person must give', async () => {
    const { lan, announce } = setup();
    await lan.sync();
    announce(skills);
    expect(lan.list()).toEqual([
      {
        key: 'MCP Skills on nas',
        name: 'skills',
        title: 'Skills',
        version: '1.0.0',
        host: 'nas.local',
        url: SKILLS_URL,
        requiredHeaders: ['Authorization'],
        needsCredentials: false,
        suggestedName: 'skills',
        addedAs: null,
      },
    ]);
  });

  it('offers one that wants a key before it says what it is, named after its instance', async () => {
    const { lan, announce } = setup();
    await lan.sync();
    announce(lanServer('Locked on nas', null, { headers: ['X-Api-Key'] }));
    expect(lan.list()).toEqual([
      expect.objectContaining({
        key: 'Locked on nas',
        name: null,
        title: null,
        version: null,
        requiredHeaders: ['X-Api-Key'],
        needsCredentials: true,
        suggestedName: 'locked-on-nas',
      }),
    ]);
  });

  it('never offers its own endpoints, by name or by this machine announcing on its port', async () => {
    const { lan, announce } = setup();
    await lan.sync();
    announce(lanServer(OWN_NAME, null, { host: 'elsewhere.local', address: '10.0.0.9' }));
    announce(lanServer('Renamed router', null, { host: 'box.local', address: '127.0.0.1', port: OWN_PORT }));
    expect(lan.list()).toEqual([]);
  });

  it('says which server is already at its URL, however the URL was written', async () => {
    const { lan, state, announce } = setup();
    await lan.sync();
    announce(skills);
    state.servers = [{ name: 'my-skills', transport: { type: TRANSPORT_STREAMABLE_HTTP, url: `${SKILLS_URL}/` } }];
    expect(lan.list()[0]).toMatchObject({ addedAs: 'my-skills' });
  });

  it('suggests a name no server has taken', async () => {
    const { lan, state, announce } = setup();
    await lan.sync();
    announce(skills);
    state.servers = [
      { name: 'skills', transport: { type: TRANSPORT_STDIO, command: 'node', args: [] } },
      { name: 'skills-2', transport: { type: TRANSPORT_STDIO, command: 'node', args: [] } },
    ];
    expect(lan.list()[0]).toMatchObject({ suggestedName: 'skills-3', addedAs: null });
  });

  it('drops a server that leaves', async () => {
    const { lan, announce, leave } = setup();
    await lan.sync();
    announce(skills);
    leave(skills);
    expect(lan.list()).toEqual([]);
  });

  it('watches only while wanted, and forgets what it found when it stops', async () => {
    const { lan, state, watch, stop, announce } = setup();
    state.wanted = false;
    await lan.sync();
    expect(watch).not.toHaveBeenCalled();
    expect(lan.isWatching()).toBe(false);

    state.wanted = true;
    await Promise.all([lan.sync(), lan.sync()]);
    expect(watch).toHaveBeenCalledOnce();
    expect(lan.isWatching()).toBe(true);
    announce(skills);

    state.wanted = false;
    await lan.sync();
    expect(stop).toHaveBeenCalledOnce();
    expect(lan.list()).toEqual([]);
  });

  it('logs a watch that cannot start, and carries on', async () => {
    const log = vi.fn();
    const lan = createLanServers({
      isWanted: () => true,
      ownInstanceNames: () => [OWN_NAME],
      ownPort: () => OWN_PORT,
      servers: () => [],
      log,
      watch: async () => {
        throw new Error('multicast is blocked');
      },
    });
    await lan.sync();
    expect(lan.isWatching()).toBe(false);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('multicast is blocked'));
  });

  it('stops on close', async () => {
    const { lan, stop } = setup();
    await lan.sync();
    await lan.close();
    expect(stop).toHaveBeenCalledOnce();
    expect(lan.isWatching()).toBe(false);
  });
});

describe('idleLanServers', () => {
  it('finds nothing and never watches', async () => {
    const lan = idleLanServers();
    await lan.sync();
    expect(lan.isWatching()).toBe(false);
    expect(lan.list()).toEqual([]);
  });
});
