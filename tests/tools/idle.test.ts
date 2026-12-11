import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CallToolResult } from '@cubicecho/mcp-host';
import { servers } from '../../server/db/tables/servers.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { sealEntries } from '../../server/secrets/secret-box.ts';
import { poolRowOf } from '../../server/tools/server-rows.ts';
import { createWorkspaceTools, type WorkspaceTools } from '../../server/tools/workspace-tools.ts';
import { closeTestDb, createTestBox, createTestDb, type TestDb } from '../helpers.ts';

const STDIO_FIXTURE = path.join(import.meta.dirname, '../fixtures/stdio-server.ts');
/** Appends the child's pid to `$START_LOG`, then becomes the fixture under the same pid. */
const LOG_AND_EXEC = 'echo $$ >> "$START_LOG"; exec "$0" "$@"';
/** Short enough to wait out in a test. */
const COMMAND_IDLE_MS = 100;
/** Bounds the fixture's calls, which answer at once; the idle clock waits this long as well. */
const CALL_TIMEOUT_MS = 1000;
/** How long the test waits for the child to be stopped. */
const STOP_WAIT_MS = 4000;

/**
 * Reads a result's first text block.
 *
 * @param result - A tool call's result.
 * @returns Its text.
 */
function textOf(result: CallToolResult): string {
  const [first] = result.content;
  return first?.type === 'text' ? first.text : '';
}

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

describe('a command server left idle', () => {
  const box = createTestBox();
  let db: TestDb;
  let tools: WorkspaceTools;
  let logDir: string;
  let startLog: string;
  let workspaceId: string;

  /**
   * Reads the pids of every child started so far.
   *
   * @returns They, oldest first.
   */
  const startedPids = async (): Promise<number[]> => (await readFile(startLog, 'utf8')).trim().split('\n').map(Number);

  beforeAll(async () => {
    db = await createTestDb();
    logDir = await mkdtemp(path.join(tmpdir(), 'ai-router-idle-'));
    startLog = path.join(logDir, 'starts.log');
    const [workspace] = await db.insert(workspaces).values({ slug: 'alpha', name: 'Alpha' }).returning();
    const [local] = await db
      .insert(servers)
      .values({
        name: 'local',
        kind: 'command',
        command: '/bin/sh',
        args: ['-c', LOG_AND_EXEC, process.execPath, STDIO_FIXTURE],
        envSealed: sealEntries(box, { START_LOG: startLog }),
      })
      .returning();
    if (workspace === undefined || local === undefined) {
      throw new Error('The fixtures were not inserted.');
    }
    workspaceId = workspace.id;
    await db.insert(workspaceServers).values({ workspaceId, serverId: local.id });
    tools = createWorkspaceTools({ db, box }, { commandIdleMs: COMMAND_IDLE_MS, callTimeoutMs: CALL_TIMEOUT_MS });
  });

  afterAll(async () => {
    await tools.close();
    await closeTestDb(db);
    await rm(logDir, { recursive: true, force: true });
  });

  it('stops the child once it goes unused, and starts it again for the next call', async () => {
    const offer = await tools.open(workspaceId);
    const first = await offer.callTool('local__echo', { text: 'hi' }, new AbortController().signal);
    expect(textOf(first)).toBe('stdio: hi');
    const [firstPid] = await startedPids();
    if (firstPid === undefined) {
      throw new Error('The child did not log its start.');
    }

    await vi.waitFor(() => expect(isRunning(firstPid)).toBe(false), { timeout: STOP_WAIT_MS, interval: 50 });
    expect(offer.listTools().map(({ name }) => name)).toContain('local__echo');

    const second = await offer.callTool('local__echo', { text: 'again' }, new AbortController().signal);
    expect(textOf(second)).toBe('stdio: again');
    const pids = await startedPids();
    expect(pids).toHaveLength(2);
    expect(pids[1]).not.toBe(firstPid);
  });

  it('never stops a url server', async () => {
    const [remote] = await db
      .insert(servers)
      .values({ name: 'remote', kind: 'url', url: 'http://127.0.0.1:1/mcp' })
      .returning();
    if (remote === undefined) {
      throw new Error('The server was not inserted.');
    }
    expect(poolRowOf(remote, box).idleTimeoutMs).toBe(0);
  });
});
