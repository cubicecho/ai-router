import { type DiscoveredServer, DiscoveryMethod } from '@cubicecho/mcp-discovery';
import {
  assertInstanceName,
  buildTxtRecord,
  type LanServer,
  type ServerWatchHandlers,
  toMcpEndpoint,
} from '@cubicecho/mcp-discovery/mdns';
import { describe, expect, it, vi } from 'vitest';
import type { SnapshotServer } from '../../server/db/snapshot.ts';
import { announcedEndpoints } from '../../server/discovery/endpoints.ts';
import { createLanServers, idleLanServers } from '../../server/discovery/lan-servers.ts';
import { TRANSPORT_STDIO, TRANSPORT_STREAMABLE_HTTP } from '../../server/tools/shapes.ts';

/** The router's own mDNS names in these tests. */
const OWN_NAMES = ['AI Router on box'];

/** A router server, as the list compares found servers with. */
type KnownServer = Pick<SnapshotServer, 'name' | 'transport'>;

/**
 * An endpoint another host announces, as `watchServers` reports it.
 *
 * @param instance - Its mDNS instance name.
 * @param serverInfo - What it says it is, or null when it wants credentials first.
 * @param [requiredHeaders] - The header names its announcement carries.
 * @returns The found server.
 */
function lanServer(
  instance: string,
  serverInfo: DiscoveredServer['serverInfo'] | null,
  requiredHeaders: string[] = [],
): LanServer {
  const txt = buildTxtRecord({ path: '/mcp', tls: false, requiredHeaders });
  const endpoint = toMcpEndpoint({ name: instance, host: 'nas.local', port: 3000, addresses: ['192.168.1.20'], txt });
  const discovered: DiscoveredServer | null =
    serverInfo === null
      ? null
      : {
          url: endpoint.url,
          method: DiscoveryMethod.Initialize,
          protocolVersions: ['2025-11-25'],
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

/**
 * A LAN watch over a fake network, with the switch and the router's servers under the test's control.
 *
 * @param [ownInstanceNames] - The router's own mDNS names.
 * @returns The watch and its controls.
 */
function setup(ownInstanceNames: readonly string[] = OWN_NAMES) {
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
    ownInstanceNames,
    servers: () => state.servers,
    log,
    watch,
  });
  const announce = (server: LanServer) => handlers?.onUp(server);
  const leave = (server: LanServer) => handlers?.onDown?.(server);
  return { lan, state, watch, stop, log, announce, leave };
}

const SKILLS_URL = 'http://192.168.1.20:3000/mcp';

const skills = lanServer('MCP Skills on nas', { name: 'skills', version: '4.0.0', title: 'Skills' }, ['Authorization']);

describe('createLanServers', () => {
  it('offers a found server under what it says it is, with a free name and the headers a person must give', async () => {
    const { lan, announce } = setup();
    await lan.sync();
    announce(skills);
    expect(lan.list()).toEqual([
      {
        key: 'MCP Skills on nas',
        serverName: 'skills',
        title: 'Skills',
        version: '4.0.0',
        url: SKILLS_URL,
        requiredHeaders: ['Authorization'],
        needsCredentials: false,
        suggestedName: 'skills',
        addedAs: null,
      },
    ]);
  });

  it('offers one that wants credentials before it says what it is, named after its instance', async () => {
    const { lan, announce } = setup();
    await lan.sync();
    announce(lanServer('Locked on nas', null));
    expect(lan.list()).toEqual([
      expect.objectContaining({
        key: 'Locked on nas',
        serverName: null,
        title: null,
        version: null,
        requiredHeaders: [],
        needsCredentials: true,
        suggestedName: 'locked-on-nas',
      }),
    ]);
  });

  it('never offers its own announcements', async () => {
    const { lan, announce } = setup();
    await lan.sync();
    announce(lanServer(OWN_NAMES[0], null, ['X-Api-Key']));
    expect(lan.list()).toEqual([]);
  });

  it.each([
    ['a long hostname', 'h'.repeat(60)],
    ['a dotted hostname', 'nas.lan'],
  ])('announces under a name fit for the wire, and knows it as its own, for %s', async (_, host) => {
    const endpoints = announcedEndpoints(host);
    const [{ name }] = endpoints;
    expect(() => assertInstanceName(name)).not.toThrow();
    const { lan, announce } = setup(endpoints.map((endpoint) => endpoint.name));
    await lan.sync();
    announce(lanServer(name, null, ['X-Api-Key']));
    expect(lan.list()).toEqual([]);
  });

  it('says which server is already at its URL, however the URL was written', async () => {
    const { lan, state, announce } = setup();
    await lan.sync();
    announce(skills);
    state.servers = [
      { name: 'my-skills', transport: { type: TRANSPORT_STREAMABLE_HTTP, url: 'http://192.168.1.20:3000/mcp/#x' } },
    ];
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
      ownInstanceNames: OWN_NAMES,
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
