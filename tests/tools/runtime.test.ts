import path from 'node:path';
import { servers } from '../../server/db/tables/servers.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { ServerState } from '../../server/servers/vocabulary.ts';
import { createWorkspaceTools, type WorkspaceTools } from '../../server/tools/workspace-tools.ts';
import { closeTestDb, createTestBox, createTestDb, type TestDb } from '../helpers.ts';

const STDIO_FIXTURE = path.join(import.meta.dirname, '../fixtures/stdio-server.ts');
/** Short enough to wait out in a test. */
const COMMAND_IDLE_MS = 100;
/** Bounds the fixture's calls, which answer at once; the idle clock waits this long as well. */
const CALL_TIMEOUT_MS = 1000;
/** How long the test waits for the child to be stopped. */
const STOP_WAIT_MS = 4000;
/** How much of an error the runtime keeps in this test. */
const ERROR_CHARS = 40;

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

describe("a server's runtime", () => {
  const box = createTestBox();
  let db: TestDb;
  let tools: WorkspaceTools;
  let workspaceId: string;
  let localId: string;
  let brokenId: string;

  beforeAll(async () => {
    db = await createTestDb();
    const [workspace] = await db.insert(workspaces).values({ slug: 'alpha', name: 'Alpha' }).returning();
    const [local, broken] = await db
      .insert(servers)
      .values([
        { name: 'local', kind: 'command', command: process.execPath, args: [STDIO_FIXTURE] },
        {
          name: 'broken',
          kind: 'command',
          command: process.execPath,
          args: ['-e', `console.error("${'x'.repeat(ERROR_CHARS)} no such server"); process.exit(1)`],
        },
      ])
      .returning();
    if (workspace === undefined || local === undefined || broken === undefined) {
      throw new Error('The fixtures were not inserted.');
    }
    workspaceId = workspace.id;
    localId = local.id;
    brokenId = broken.id;
    await db.insert(workspaceServers).values([
      { workspaceId, serverId: local.id },
      { workspaceId, serverId: broken.id },
    ]);
    tools = createWorkspaceTools(
      { db, box },
      { commandIdleMs: COMMAND_IDLE_MS, callTimeoutMs: CALL_TIMEOUT_MS, runtimeErrorChars: ERROR_CHARS },
    );
  });

  afterAll(async () => {
    await tools.close();
    await closeTestDb(db);
  });

  it('is stopped, then running after a call, stopped again once idle, and restarted afresh', async () => {
    expect(tools.runtimes.runtimeOf(localId)).toEqual({
      state: ServerState.Stopped,
      pid: null,
      startedAt: null,
      lastError: null,
      toolCount: 0,
      callCount: 0,
      lastCallAt: null,
      handles: 0,
    });

    const offer = await tools.open(workspaceId);
    await offer.callTool('local__echo', { text: 'hi' }, new AbortController().signal);
    const running = tools.runtimes.runtimeOf(localId);
    expect(running).toMatchObject({ state: ServerState.Running, toolCount: 4, callCount: 1, lastError: null });
    expect(running.pid).toEqual(expect.any(Number));
    expect(running.startedAt).not.toBeNull();
    expect(running.lastCallAt).not.toBeNull();
    const firstPid = running.pid ?? 0;

    await vi.waitFor(() => expect(tools.runtimes.runtimeOf(localId).state).toBe(ServerState.Stopped), {
      timeout: STOP_WAIT_MS,
      interval: 50,
    });
    expect(tools.runtimes.runtimeOf(localId)).toMatchObject({ pid: null, startedAt: null, toolCount: 4, callCount: 1 });
    await vi.waitFor(() => expect(isRunning(firstPid)).toBe(false), { timeout: STOP_WAIT_MS, interval: 50 });

    await offer.callTool('local__echo', { text: 'again' }, new AbortController().signal);
    const again = tools.runtimes.runtimeOf(localId);
    expect(again).toMatchObject({ state: ServerState.Running, callCount: 2 });
    const secondPid = again.pid ?? 0;
    expect(secondPid).not.toBe(firstPid);

    const restarted = await tools.runtimes.restart(localId);
    expect(restarted).toMatchObject({ state: ServerState.Stopped, pid: null, callCount: 2 });
    await vi.waitFor(() => expect(isRunning(secondPid)).toBe(false), { timeout: STOP_WAIT_MS, interval: 50 });

    await tools.open(workspaceId);
    const fresh = tools.runtimes.runtimeOf(localId);
    expect(fresh.state).toBe(ServerState.Running);
    expect(fresh.pid).not.toBe(secondPid);
  });

  it("reads a failed start as an error with the end of the child's stderr, and a restart clears it", async () => {
    await tools.open(workspaceId);
    const failed = tools.runtimes.runtimeOf(brokenId);
    expect(failed.state).toBe(ServerState.Error);
    expect(failed.lastError).toContain('no such server');
    expect(failed.lastError?.length).toBeLessThanOrEqual(ERROR_CHARS);

    const restarted = await tools.runtimes.restart(brokenId);
    expect(restarted).toMatchObject({ state: ServerState.Stopped, lastError: null });
  });

  it('reads a server the pool has not met as stopped', () => {
    expect(tools.runtimes.runtimeOf('01900000-0000-7000-8000-000000000000').state).toBe(ServerState.Stopped);
  });
});
