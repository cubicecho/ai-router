import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CallToolResult } from '@cubicecho/mcp-host';
import { BOTH_ERAS, type Client } from '@cubicecho/mcp-host/testing';
import { eq } from 'drizzle-orm';
import express from 'express';
import { servers } from '../../server/db/tables/servers.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { sealEntries } from '../../server/secrets/secret-box.ts';
import { ServerIsolation } from '../../server/servers/vocabulary.ts';
import { createToolsDoor, TOOLS_PATH, type ToolsDoor } from '../../server/tools/door.ts';
import { SESSION_HANDLE_ARG } from '../../server/tools/session-handles.ts';
import { createWorkspaceTools, type WorkspaceTools } from '../../server/tools/workspace-tools.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, type TestDb } from '../helpers.ts';

const COUNTER_FIXTURE = path.join(import.meta.dirname, '../fixtures/counter-server.ts');
/** Short enough to wait out in a test. */
const HANDLE_IDLE_MS = 100;
/** How long the test waits for a handle to expire. */
const EXPIRE_WAIT_MS = 4000;
/** Appends the child's pid to `$START_LOG`, then becomes the fixture under the same pid. */
const LOG_AND_EXEC = 'echo $$ >> "$START_LOG"; exec "$0" "$@"';

/**
 * Whether a process is still running.
 *
 * @param pid - The process.
 * @returns True while it is.
 */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads a result's first text block.
 *
 * @param result - A tool call's result.
 * @returns Its text.
 */
function textOf(result: Awaited<ReturnType<Client['callTool']>> | CallToolResult): string {
  const [first] = 'content' in result ? result.content : [];
  return first?.type === 'text' ? first.text : '';
}

/**
 * Reads the handle `open_session` answered.
 *
 * @param result - Its result.
 * @returns The handle.
 */
function handleOf(result: Awaited<ReturnType<Client['callTool']>> | CallToolResult): string {
  const structured = 'structuredContent' in result ? result.structuredContent : undefined;
  const handle = new Map(Object.entries(structured ?? {})).get(SESSION_HANDLE_ARG);
  if (typeof handle !== 'string') {
    throw new Error(`open_session answered no handle: ${textOf(result)}`);
  }
  return handle;
}

/**
 * Stores the workspaces and an isolated counter server both of them have.
 *
 * @param db - The test database.
 * @returns The workspaces' ids and the server's.
 */
async function seed(db: TestDb): Promise<{ alphaId: string; betaId: string; counterId: string }> {
  const [alpha] = await db.insert(workspaces).values({ slug: 'alpha', name: 'Alpha' }).returning();
  const [beta] = await db.insert(workspaces).values({ slug: 'beta', name: 'Beta' }).returning();
  const [counter] = await db
    .insert(servers)
    .values({
      name: 'counter',
      kind: 'command',
      command: process.execPath,
      args: [COUNTER_FIXTURE],
      isolation: ServerIsolation.Handle,
    })
    .returning();
  if (alpha === undefined || beta === undefined || counter === undefined) {
    throw new Error('The fixtures were not inserted.');
  }
  await db.insert(workspaceServers).values([
    { workspaceId: alpha.id, serverId: counter.id },
    { workspaceId: beta.id, serverId: counter.id },
  ]);
  return { alphaId: alpha.id, betaId: beta.id, counterId: counter.id };
}

describe('a server isolated by session handle on /mcp/w/<workspace>', () => {
  const box = createTestBox();
  let db: TestDb;
  let door: ToolsDoor;
  let listening: Server;
  let base: string;
  let counterId: string;

  beforeAll(async () => {
    db = await createTestDb();
    ({ counterId } = await seed(db));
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
    await closeTestDb(db);
  });

  describe.each(BOTH_ERAS)('%s era', (_era, connect) => {
    let client: Client;

    /**
     * Connects to a workspace's door.
     *
     * @param slug - The workspace.
     * @returns The client.
     */
    const connectTo = (slug: string): Promise<Client> =>
      connect({ fetch: (request) => fetch(request) }, { url: `${base}/mcp/w/${slug}` });

    beforeEach(async () => {
      client = await connectTo('alpha');
    });
    afterEach(() => client.close());

    it('offers open_session and close_session, and a required session_handle on every other tool', async () => {
      const { tools } = await client.listTools();
      expect(tools.map(({ name }) => name)).toEqual([
        'counter__open_session',
        'counter__close_session',
        'counter__count',
      ]);
      const count = tools.find(({ name }) => name === 'counter__count');
      expect(count?.inputSchema.required).toContain('session_handle');
      expect(count?.inputSchema.properties).toHaveProperty('session_handle');
    });

    it('tells the client how to open a session in the server’s instructions', () => {
      expect(client.getInstructions()).toMatch(/## counter\n\n.*open_session.*session_handle/s);
    });

    it('runs each handle on an instance of its own, so two handles never share state', async () => {
      const first = handleOf(await client.callTool({ name: 'counter__open_session', arguments: {} }));
      const second = handleOf(await client.callTool({ name: 'counter__open_session', arguments: {} }));
      expect(first).not.toBe(second);
      const count = (session_handle: string) =>
        client.callTool({ name: 'counter__count', arguments: { session_handle } }).then(textOf);
      expect(await count(first)).toBe('1');
      expect(await count(first)).toBe('2');
      expect(await count(second)).toBe('1');
      expect(await count(first)).toBe('3');
      await client.callTool({ name: 'counter__close_session', arguments: { session_handle: first } });
      await client.callTool({ name: 'counter__close_session', arguments: { session_handle: second } });
    });

    it('refuses a call with no handle, or one it does not know, as a tool error', async () => {
      const missing = await client.callTool({ name: 'counter__count', arguments: {} });
      const unknown = await client.callTool({ name: 'counter__count', arguments: { session_handle: 'ses_nope' } });
      expect(missing.isError).toBe(true);
      expect(textOf(missing)).toMatch(/counter__open_session/);
      expect(unknown.isError).toBe(true);
      expect(textOf(unknown)).toMatch(/Unknown or expired session_handle/);
    });

    it('refuses a handle opened through another workspace', async () => {
      const handle = handleOf(await client.callTool({ name: 'counter__open_session', arguments: {} }));
      const beta = await connectTo('beta');
      const through = await beta.callTool({ name: 'counter__count', arguments: { session_handle: handle } });
      await beta.close();
      await client.callTool({ name: 'counter__close_session', arguments: { session_handle: handle } });
      expect(through.isError).toBe(true);
    });

    it('refuses a handle once it is closed', async () => {
      const handle = handleOf(await client.callTool({ name: 'counter__open_session', arguments: {} }));
      const closed = await client.callTool({ name: 'counter__close_session', arguments: { session_handle: handle } });
      const after = await client.callTool({ name: 'counter__count', arguments: { session_handle: handle } });
      expect(closed.isError).toBeFalsy();
      expect(after.isError).toBe(true);
    });

    it('counts a handle’s calls and open handles in the server’s runtime, and closes them on a restart', async () => {
      const before = door.runtimes.runtimeOf(counterId);
      const handle = handleOf(await client.callTool({ name: 'counter__open_session', arguments: {} }));
      await client.callTool({ name: 'counter__count', arguments: { session_handle: handle } });
      const during = door.runtimes.runtimeOf(counterId);
      const restarted = await door.runtimes.restart(counterId);
      const after = await client.callTool({ name: 'counter__count', arguments: { session_handle: handle } });
      expect(during.callCount).toBe(before.callCount + 1);
      expect(during.handles).toBe(before.handles + 1);
      expect(restarted.handles).toBe(0);
      expect(after.isError).toBe(true);
    });

    it('closes its handles once the server’s row changes', async () => {
      const handle = handleOf(await client.callTool({ name: 'counter__open_session', arguments: {} }));
      await db
        .update(servers)
        .set({ args: [COUNTER_FIXTURE, 'changed'] })
        .where(eq(servers.id, counterId));
      // The change is read when the next request readies the workspace.
      const after = await connectTo('alpha');
      const result = await after.callTool({ name: 'counter__count', arguments: { session_handle: handle } });
      await after.close();
      await db
        .update(servers)
        .set({ args: [COUNTER_FIXTURE] })
        .where(eq(servers.id, counterId));
      expect(result.isError).toBe(true);
    });
  });
});

describe('session handles over time', () => {
  const box = createTestBox();
  let db: TestDb;
  let alphaId: string;
  let counterId: string;
  const opened: WorkspaceTools[] = [];

  /**
   * Builds workspace tools that are closed after the tests.
   *
   * @param overrides - The handle settings to use.
   * @returns The tools.
   */
  const toolsWith = (overrides: Parameters<typeof createWorkspaceTools>[1]): WorkspaceTools => {
    const tools = createWorkspaceTools({ db, box }, overrides);
    opened.push(tools);
    return tools;
  };

  beforeAll(async () => {
    db = await createTestDb();
    ({ alphaId, counterId } = await seed(db));
  });

  afterAll(async () => {
    await Promise.all(opened.map((tools) => tools.close()));
    await closeTestDb(db);
  });

  it('expires a handle left unused, and stops its instance', async () => {
    const logDir = await mkdtemp(path.join(tmpdir(), 'ai-router-handles-'));
    const startLog = path.join(logDir, 'starts.log');
    await db
      .update(servers)
      .set({
        command: '/bin/sh',
        args: ['-c', LOG_AND_EXEC, process.execPath, COUNTER_FIXTURE],
        envSealed: sealEntries(box, { START_LOG: startLog }),
      })
      .where(eq(servers.id, counterId));
    const tools = toolsWith({ handleIdleMs: HANDLE_IDLE_MS });
    const offer = await tools.open(alphaId);
    const signal = new AbortController().signal;
    const handle = handleOf(await offer.callTool('counter__open_session', {}, signal));
    // The shared instance started first, to list the tools; the handle's own started second.
    const [shared, own] = (await readFile(startLog, 'utf8')).trim().split('\n').map(Number);
    if (shared === undefined || own === undefined) {
      throw new Error('The handle did not start an instance of its own.');
    }

    await vi.waitFor(() => expect(isRunning(own)).toBe(false), { timeout: EXPIRE_WAIT_MS, interval: 50 });
    const result = await offer.callTool('counter__count', { session_handle: handle }, signal);
    await rm(logDir, { recursive: true, force: true });
    expect(textOf(result)).toMatch(/Unknown or expired/);
    expect(isRunning(shared)).toBe(true);
  });

  it('opens no more handles on a server than its cap', async () => {
    const tools = toolsWith({ maxHandlesPerServer: 2 });
    const offer = await tools.open(alphaId);
    const signal = new AbortController().signal;
    const first = await offer.callTool('counter__open_session', {}, signal);
    const second = await offer.callTool('counter__open_session', {}, signal);
    const third = await offer.callTool('counter__open_session', {}, signal);
    expect(first.isError).toBeFalsy();
    expect(second.isError).toBeFalsy();
    expect(third.isError).toBe(true);
    expect(textOf(third)).toMatch(/Too many sessions/);
  });
});
