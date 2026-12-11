import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpStatus } from '@cubicecho/server-kit/http';
import type { WorkerConfig } from '../../ai-router-worker/config.ts';
import { type RunningWorker, startWorker } from '../../ai-router-worker/worker.ts';
import { Harness } from '../../protocol/worker.ts';
import { McpTaskStatus } from '../../server/agent-tools/vocabulary.ts';
import { RUNS_PATH } from '../../server/runs/doors.ts';
import { closeTask } from '../../server/tasks/service.ts';
import type { TasksClient } from '../agent-tools/tasks-client.ts';
import { closeTestDb, createTestDb, type TestDb } from '../helpers.ts';
import { attach } from '../runs/attach.ts';
import { post, startTestApp, type TestApp } from '../tasks/fixtures.ts';
import { askAgent, connectAgents } from './agents.ts';
import { createWorkspace, readTask, setRunners, taskReaches, transcriptOf } from './graphql.ts';

// Attach, the whole way: the real worker runs a `claude` task on the stand-in Claude Code in a real pseudo-terminal,
// its output reaches GET /runs/:id/terminal, and the keys and size posted to the app reach the stand-in. Claude Code
// stays open between the task's runs, and closing the task closes it.

/** How long a run may take: Claude Code is a process, and each hook another. */
const RUN_TIMEOUT_MS = 20_000;
/** How long the test may take: three runs in a row, and the close. */
const TEST_TIMEOUT_MS = 4 * RUN_TIMEOUT_MS;
const FAKE_CLAUDE = fileURLToPath(new URL('../ai-router-worker/fake-claude.ts', import.meta.url));

let db: TestDb;
let app: TestApp;
let worker: RunningWorker;
let client: TasksClient;
let root: string;
let bin: string;

beforeAll(async () => {
  db = await createTestDb();
  app = await startTestApp(db);
  await createWorkspace(app.base, 'code');
  await setRunners(app.base, 'code', [{ harness: Harness.Claude, model: 'sonnet' }]);

  // Outside the checkout: a network share may not keep the bit that makes the stand-in executable.
  bin = mkdtempSync(join(tmpdir(), 'e2e-claude-'));
  const command = join(bin, 'claude');
  writeFileSync(command, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_CLAUDE}" "$@"\n`);
  chmodSync(command, 0o755);
  root = mkdtempSync(join(tmpdir(), 'e2e-claude-worker-'));
  const config: WorkerConfig = {
    appUrl: app.base,
    name: 'claude-worker',
    machine: 'e2e-machine',
    workspaces: null,
    maxRuns: 1,
    root,
    harnesses: [{ name: Harness.Claude, models: ['sonnet'] }],
    claude: { command, permissionMode: 'acceptEdits', kept: { idleCloseMs: 60_000, maxKeptSessions: 4 } },
    opencode: null,
    localServers: [],
    version: '0.0.0-test',
  };
  worker = startWorker(config, {
    settings: { reconnectMinMs: 50, eventFlushMs: 10, sendRetryMs: 10, killGraceMs: 500 },
    claudeSettings: {
      readyQuietMs: 100,
      pasteEnterDelayMs: 30,
      transcriptPollMs: 100,
      terminalFlushMs: 20,
    },
  });
  client = await connectAgents(app.base);
});

afterAll(async () => {
  await client.close();
  await worker.stop();
  await app.close();
  await closeTestDb(db);
  rmSync(root, { recursive: true, force: true });
  rmSync(bin, { recursive: true, force: true });
});

describe('Attach, end to end', () => {
  it(
    'shows a needs_you terminal, types into it, follows the runs that take it over, and closes it with the task',
    async () => {
      // The MCP task asks once the run asks for the permission: the task waits for a person.
      const { taskId, status } = await askAgent(client, 'code/sonnet', 'Ask for permission.', {
        timeoutMs: RUN_TIMEOUT_MS,
      });
      expect(status).toBe(McpTaskStatus.InputRequired);
      const asked = await taskReaches(app.base, taskId, 'needs_you', RUN_TIMEOUT_MS);
      const first = asked.runs[0]?.id ?? '';

      const attached = await attach(app.base, first);
      expect(attached.status).toBe(HttpStatus.Ok);
      await vi.waitFor(() => expect(attached.text()).toContain('PROMPT:Ask for permission.'));

      const keys = await post(`${app.base}${RUNS_PATH}/${first}/keys`, { data: Buffer.from('1').toString('base64') });
      expect(keys.status).toBe(HttpStatus.NoContent);
      await vi.waitFor(() => expect(attached.text()).toContain('KEYS:"1"'), { timeout: RUN_TIMEOUT_MS });
      const resize = await post(`${app.base}${RUNS_PATH}/${first}/resize`, { cols: 100, rows: 30 });
      expect(resize.status).toBe(HttpStatus.NoContent);
      await vi.waitFor(() => expect(attached.text()).toContain('SIZE:100x30'), { timeout: RUN_TIMEOUT_MS });

      // The next run of the task takes the open terminal over: the first run's stream ends, and the new run's has it all.
      await askAgent(client, 'code/sonnet', 'Thanks, now finish.', { taskId, timeoutMs: RUN_TIMEOUT_MS });
      const done = await taskReaches(app.base, taskId, 'idle', RUN_TIMEOUT_MS);
      expect(transcriptOf(done).at(-1)).toEqual(['assistant', 'Done: Thanks, now finish.']);
      await vi.waitFor(() => expect(attached.isEnded()).toBe(true));
      const second = done.runs[1]?.id ?? '';
      const reattached = await attach(app.base, second);
      await vi.waitFor(() => expect(reattached.text()).toContain('PROMPT:Thanks, now finish.'));
      expect(reattached.text()).toContain('KEYS:"1"');
      reattached.close();

      // An idle finish keeps Claude Code open too: the third run pastes into the same process.
      await vi.waitFor(async () => expect((await readTask(app.base, taskId)).runs[1]?.terminalOpen).toBe(true));
      await askAgent(client, 'code/sonnet', 'And one more.', { taskId, timeoutMs: RUN_TIMEOUT_MS });
      const again = await taskReaches(app.base, taskId, 'idle', RUN_TIMEOUT_MS);
      expect(again.runs).toHaveLength(3);
      expect(transcriptOf(again).at(-1)).toEqual(['assistant', 'Done: And one more.']);
      const launches = readFileSync(join(root, 'tasks', taskId, 'claude-args.jsonl'), 'utf8')
        .trim()
        .split('\n');
      expect(launches).toHaveLength(1);
      const third = again.runs[2]?.id ?? '';
      await vi.waitFor(async () => expect((await readTask(app.base, taskId)).runs[2]?.terminalOpen).toBe(true));
      const last = await attach(app.base, third);
      await vi.waitFor(() => expect(last.text()).toContain('PROMPT:And one more.'));

      // Closing releases it (through the service: no door closes a task): the worker stops Claude Code and says so,
      // and Attach goes.
      await closeTask(app.tasks, taskId);
      await vi.waitFor(() => expect(last.isEnded()).toBe(true), { timeout: RUN_TIMEOUT_MS });
      expect((await readTask(app.base, taskId)).runs[2]?.terminalOpen).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );
});
