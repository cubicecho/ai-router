import path from 'node:path';
import { McpPool, type McpServerConfig } from '@cubicecho/agent-mcp-pool';
import { z } from 'zod';
import { createServerSignals, ListKind, type ServerSignal } from '../../server/tools/server-signals.ts';
import { handleKey } from '../../server/tools/session-handles.ts';
import { HELD_TOOL, LEGACY_FLAG, NOTIFYING_LOGGER, NOTIFYING_URI } from '../fixtures/notifying-tools.ts';

const NOTIFYING_SERVER = path.join(import.meta.dirname, '../fixtures/notifying-server.ts');
/** How long a test waits for something it expects not to come. */
const QUIET_MS = 300;

/** What the legacy fixture's `held` tool answers. */
const heldSchema = z.object({ uris: z.array(z.string()), level: z.string().nullable() });

/**
 * A notifying fixture as the pool dials it.
 *
 * @param id - Its id, and its name.
 * @param args - More arguments for it.
 * @returns The row.
 */
function notifyingRow(id: string, args: string[] = []): McpServerConfig {
  return {
    id,
    slug: id,
    label: id,
    enabled: true,
    transport: 'stdio',
    command: process.execPath,
    args: [NOTIFYING_SERVER, ...args],
  };
}

describe('the servers’ signals', () => {
  const pool = new McpPool({ clientName: 'signals-test', clientVersion: '0.0.0', log: {} });
  const signals = createServerSignals(pool);
  const heard: ServerSignal[] = [];

  /**
   * Asks the legacy fixture what it holds.
   *
   * @returns The URIs it is subscribed to, and its level.
   */
  const held = async () => {
    const result = await pool.call(`legacy__${HELD_TOOL}`, {}, { servers: ['legacy'], raw: true });
    const [first] = result.content;
    return heldSchema.parse(JSON.parse(first?.type === 'text' ? first.text : '{}'));
  };

  /**
   * The resource updates heard from a server since the test began.
   *
   * @param serverId - The server.
   * @returns Their URIs.
   */
  const updatesFrom = (serverId: string) =>
    heard.flatMap((signal) => (signal.kind === 'resource-updated' && signal.serverId === serverId ? [signal.uri] : []));

  beforeAll(async () => {
    signals.listen((signal) => heard.push(signal));
    await pool.sync([notifyingRow('legacy', [LEGACY_FLAG]), notifyingRow('modern')]);
    await Promise.all(['legacy', 'modern'].map((id) => pool.use(id, async () => undefined)));
  });
  afterAll(() => pool.shutdown());
  beforeEach(() => {
    heard.length = 0;
  });

  it('subscribes a 2025-era server once for every holder, and unsubscribes once the last lets go', async () => {
    await signals.subscribe('a', 'legacy', NOTIFYING_URI);
    await signals.subscribe('b', 'legacy', NOTIFYING_URI);
    const both = await held();
    await signals.unsubscribe('a', 'legacy', NOTIFYING_URI);
    const one = await held();
    await signals.release('b');
    const none = await held();
    expect(both.uris).toEqual([NOTIFYING_URI]);
    expect(one.uris).toEqual([NOTIFYING_URI]);
    expect(none.uris).toEqual([]);
  });

  it('hears a 2026-07-28 server’s updates only while someone holds the subscription', async () => {
    await signals.subscribe('a', 'modern', NOTIFYING_URI);
    await signals.subscribe('b', 'modern', NOTIFYING_URI);
    await signals.release('a');
    await pool.call('modern__touch', {}, { servers: ['modern'] });
    await vi.waitFor(() => expect(updatesFrom('modern')).toEqual([NOTIFYING_URI]));
    await signals.release('b');
    await pool.call('modern__touch', {}, { servers: ['modern'] });
    await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
    expect(updatesFrom('modern')).toEqual([NOTIFYING_URI]);
  });

  it('sends a 2025-era server the most verbose level its holders want, and the next once that one goes', async () => {
    await signals.setLevel('quiet', ['legacy', 'modern'], 'error');
    await signals.setLevel('loud', ['legacy'], 'debug');
    const loud = await held();
    await signals.release('loud');
    const quiet = await held();
    await signals.release('quiet');
    expect(loud.level).toBe('debug');
    expect(quiet.level).toBe('error');
  });

  it('skips a server the pool doesn’t run', async () => {
    await signals.subscribe('a', 'built-in', NOTIFYING_URI);
    await signals.setLevel('a', ['built-in'], 'debug');
    await signals.release('a');
    expect(heard).toEqual([]);
  });

  it.each(['legacy', 'modern'])('hears %s’s list changes, by list', async (serverId) => {
    await pool.call(`${serverId}__add_prompt`, {}, { servers: [serverId] });
    await pool.call(`${serverId}__add_resource`, {}, { servers: [serverId] });
    await pool.call(`${serverId}__add_tool`, {}, { servers: [serverId] });
    await vi.waitFor(() => {
      const lists = heard.flatMap((signal) =>
        signal.kind === 'list-changed' && signal.serverId === serverId ? [signal.list] : [],
      );
      expect(new Set(lists)).toEqual(new Set([ListKind.Prompts, ListKind.Resources, ListKind.Tools]));
    });
  });

  it('hears a server’s log lines as its own, from a session handle’s instance too', async () => {
    const key = handleKey('legacy', 'h');
    const handleRow = { ...notifyingRow(key, [LEGACY_FLAG]), slug: 'session' };
    await pool.sync([notifyingRow('legacy', [LEGACY_FLAG]), notifyingRow('modern'), handleRow]);
    await pool.call('legacy__log', { level: 'info', text: 'shared' }, { servers: ['legacy'] });
    await pool.call('session__log', { level: 'warning', text: 'own' }, { servers: [key] });
    await vi.waitFor(() =>
      expect(heard.filter(({ kind }) => kind === 'log')).toEqual([
        { kind: 'log', serverId: 'legacy', message: { level: 'info', logger: NOTIFYING_LOGGER, data: 'shared' } },
        { kind: 'log', serverId: 'legacy', message: { level: 'warning', logger: NOTIFYING_LOGGER, data: 'own' } },
      ]),
    );
    await pool.sync([notifyingRow('legacy', [LEGACY_FLAG]), notifyingRow('modern')]);
  });

  it('tells its listeners of changed rows, and nothing for no change', () => {
    signals.rowsChanged({ serverIds: ['legacy'] });
    signals.rowsChanged({});
    expect(heard).toEqual([{ kind: 'rows-changed', serverIds: ['legacy'], workspaceIds: [] }]);
  });
});
