import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { servers } from '../../server/db/tables/servers.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { sealEntries } from '../../server/secrets/secret-box.ts';
import { poolRowOf } from '../../server/tools/server-rows.ts';
import { createWorkspaceTools, type WorkspaceTools } from '../../server/tools/workspace-tools.ts';
import { closeTestDb, createTestBox, createTestDb, type TestDb } from '../helpers.ts';

const STDIO_FIXTURE = path.join(import.meta.dirname, '../fixtures/stdio-server.ts');
/** Appends the child's name and pid to `$START_LOG`, then becomes the fixture under the same pid. */
const LOG_AND_EXEC = 'echo "$SERVER_NAME $$" >> "$START_LOG"; exec "$0" "$@"';
/** Short enough to wait out in a test. */
const COMMAND_IDLE_MS = 100;
/** Bounds the fixture's calls; the idle clock waits this long as well. */
const CALL_TIMEOUT_MS = 1000;
/** Longer than a server left idle takes to be stopped. */
const PAST_IDLE_MS = 2000;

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

describe('servers kept warm', () => {
  const box = createTestBox();
  let db: TestDb;
  let tools: WorkspaceTools;
  let logDir: string;
  let startLog: string;
  let lazyId: string;

  /**
   * Reads which servers' children started, and their pids.
   *
   * @returns Each start as its server's name and pid, oldest first.
   */
  const starts = async (): Promise<{ name: string; pid: number }[]> => {
    const text = await readFile(startLog, 'utf8').catch(() => '');
    return text
      .trim()
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => {
        const [name = '', pid = ''] = line.split(' ');
        return { name, pid: Number(pid) };
      });
  };

  /**
   * A command server running the fixture, logging its starts under its name.
   *
   * @param name - Its name.
   * @param keepWarm - Whether it is kept warm.
   * @returns The row's values.
   */
  const commandServer = (name: string, keepWarm: boolean) => ({
    name,
    kind: 'command' as const,
    command: '/bin/sh',
    args: ['-c', LOG_AND_EXEC, process.execPath, STDIO_FIXTURE],
    envSealed: sealEntries(box, { START_LOG: startLog, SERVER_NAME: name }),
    keepWarm,
  });

  beforeAll(async () => {
    db = await createTestDb();
    logDir = await mkdtemp(path.join(tmpdir(), 'ai-router-warm-'));
    startLog = path.join(logDir, 'starts.log');
    const [workspace] = await db.insert(workspaces).values({ slug: 'alpha', name: 'Alpha' }).returning();
    const [warm] = await db.insert(servers).values(commandServer('warm', true)).returning();
    const [lazy] = await db.insert(servers).values(commandServer('lazy', false)).returning();
    const [unlinked] = await db.insert(servers).values(commandServer('unlinked', true)).returning();
    if (workspace === undefined || warm === undefined || lazy === undefined || unlinked === undefined) {
      throw new Error('The fixtures were not inserted.');
    }
    lazyId = lazy.id;
    await db.insert(workspaceServers).values([
      { workspaceId: workspace.id, serverId: warm.id },
      { workspaceId: workspace.id, serverId: lazy.id },
    ]);
    tools = createWorkspaceTools({ db, box }, { commandIdleMs: COMMAND_IDLE_MS, callTimeoutMs: CALL_TIMEOUT_MS });
  });

  afterAll(async () => {
    await tools.close();
    await closeTestDb(db);
    await rm(logDir, { recursive: true, force: true });
  });

  it('starts a linked server kept warm with no request, and leaves the others to their first request', async () => {
    expect(await tools.warm()).toBe(1);
    expect((await starts()).map(({ name }) => name)).toEqual(['warm']);
  });

  it('never stops a command server kept warm for idleness', async () => {
    const [started] = await starts();
    if (started === undefined) {
      throw new Error('The warm server did not log its start.');
    }
    await new Promise((resolve) => setTimeout(resolve, PAST_IDLE_MS));
    expect(isRunning(started.pid)).toBe(true);
    const [row] = await db.select().from(servers).where(eq(servers.name, 'warm'));
    expect(row === undefined ? undefined : poolRowOf(row, box).idleTimeoutMs).toBe(0);
  });

  it('starts a server once it is turned to keep warm, when its row changes', async () => {
    await db.update(servers).set({ keepWarm: true }).where(eq(servers.id, lazyId));
    tools.signals.rowsChanged({ serverIds: [lazyId] });
    await vi.waitFor(async () => expect((await starts()).map(({ name }) => name)).toContain('lazy'), {
      timeout: PAST_IDLE_MS,
      interval: 50,
    });
  });
});
