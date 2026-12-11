import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RunEventKind } from '@cubicecho/agent-core';
import type { WorkerConfig } from '../../ai-router-worker/config.ts';
import type { ClaudeHarnessSettings } from '../../ai-router-worker/defaults.ts';
import { type RunningWorker, startWorker } from '../../ai-router-worker/worker.ts';
import { type Assignment, ChannelMessageType, Harness, RunError, RunOutcome } from '../../protocol/worker.ts';
import { type FakeApp, startFakeApp } from './fake-app.ts';

/** How long a run may take: Claude Code is a process, and each hook another. */
const RUN_TIMEOUT_MS = 15_000;
const FAKE_CLAUDE = fileURLToPath(new URL('./fake-claude.ts', import.meta.url));

const SETTINGS = {
  reconnectMinMs: 50,
  reconnectMaxMs: 200,
  eventFlushMs: 10,
  sendRetryMs: 10,
  killGraceMs: 500,
  stopDeadlineMs: 5_000,
};

const CLAUDE_SETTINGS = {
  readyQuietMs: 100,
  sessionStartTimeoutMs: 5_000,
  pasteEnterDelayMs: 30,
  submitRetryMs: 5_000,
  transcriptPollMs: 100,
  terminalFlushMs: 20,
  idleCloseMs: 10_000,
  maxKeptSessions: 4,
};

let app: FakeApp;
let worker: RunningWorker | undefined;
let root: string;
let command: string;

/**
 * Starts a worker that offers `claude`, run by the fake.
 *
 * @param claudeSettings - Settings to change from the test's.
 * @returns The worker.
 */
function start(claudeSettings: Partial<ClaudeHarnessSettings> = {}): RunningWorker {
  const settings = { ...CLAUDE_SETTINGS, ...claudeSettings };
  const config: WorkerConfig = {
    appUrl: app.url,
    name: 'test-worker',
    machine: 'test-machine',
    workspaces: null,
    maxRuns: 1,
    root,
    harnesses: [{ name: Harness.Claude, models: ['sonnet'] }],
    claude: {
      command,
      permissionMode: 'acceptEdits',
      kept: { idleCloseMs: settings.idleCloseMs, maxKeptSessions: settings.maxKeptSessions },
    },
    opencode: null,
    localServers: [],
    version: '0.0.0-test',
  };
  worker = startWorker(config, { settings: SETTINGS, claudeSettings: settings });
  return worker;
}

/**
 * Queues a `claude` task.
 *
 * @param text - The task's message.
 * @param overrides - Fields of the assignment to change.
 * @returns The assignment.
 */
function queue(text: string, overrides: Partial<Assignment> = {}): Assignment {
  return app.queue([{ role: 'user', content: text }], { harness: Harness.Claude, model: 'sonnet', ...overrides });
}

/**
 * Waits for a run's finish.
 *
 * @param runId - The run.
 * @returns The finish.
 */
function finishOf(runId: string) {
  return vi.waitFor(
    () => {
      const finish = app.finishes.get(runId);
      expect(finish).toBeDefined();
      return finish;
    },
    { timeout: RUN_TIMEOUT_MS, interval: 20 },
  );
}

/**
 * Waits until a run's terminal has shown some text.
 *
 * @param runId - The run.
 * @param text - The text.
 */
async function shown(runId: string, text: string): Promise<void> {
  await vi.waitFor(() => expect(app.terminal.get(runId) ?? '').toContain(text), {
    timeout: RUN_TIMEOUT_MS,
    interval: 20,
  });
}

/**
 * Waits until the worker has told the app a run's terminal closed.
 *
 * @param runId - The run.
 */
async function closed(runId: string): Promise<void> {
  await vi.waitFor(() => expect(app.terminalClosed).toContain(runId), { timeout: RUN_TIMEOUT_MS, interval: 20 });
}

/**
 * The arguments each launch of Claude Code in a task's folder got.
 *
 * @param taskId - The task.
 * @returns One list per launch.
 */
function launches(taskId: string): string[][] {
  const text = readFileSync(join(root, 'tasks', taskId, 'claude-args.jsonl'), 'utf8');
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as string[]);
}

/**
 * Reads a flag's value from a launch.
 *
 * @param args - The launch's arguments.
 * @param flag - The flag.
 * @returns The word after it.
 */
function flagOf(args: string[], flag: string): string | undefined {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : args[at + 1];
}

beforeAll(() => {
  // Outside the checkout: a network share may not keep the bit that makes the stand-in executable.
  const bin = mkdtempSync(join(tmpdir(), 'fake-claude-'));
  command = join(bin, 'claude');
  writeFileSync(command, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_CLAUDE}" "$@"\n`);
  chmodSync(command, 0o755);
});

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'claude-worker-'));
  app = await startFakeApp();
});

afterEach(async () => {
  await worker?.stop();
  worker = undefined;
  await app.close();
  rmSync(root, { recursive: true, force: true });
});

describe('the claude harness', { timeout: 30_000 }, () => {
  it('starts Claude Code, pastes the task, reports the turn and finishes idle with the session', async () => {
    const { runId, taskId, mcpUrl } = queue('Find the answer.');
    start();
    const finish = await finishOf(runId);

    const [args = []] = launches(taskId);
    const sessionId = flagOf(args, '--session-id');
    expect(sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(flagOf(args, '--model')).toBe('sonnet');
    expect(flagOf(args, '--permission-mode')).toBe('acceptEdits');
    expect(flagOf(args, '--append-system-prompt')).toBe('Be brief.');
    expect(JSON.parse(flagOf(args, '--mcp-config') ?? '{}')).toEqual({
      mcpServers: { 'ai-router': { type: 'http', url: mcpUrl } },
    });
    expect(args).toContain('--strict-mcp-config');

    expect(finish).toMatchObject({ outcome: RunOutcome.Idle, harnessSession: sessionId });
    expect(finish?.messages).toEqual([
      {
        role: 'assistant',
        content: 'Working on it.',
        tool_calls: [
          { id: 'toolu_1', type: 'function', function: { name: 'search', arguments: '{"q":"Find the answer."}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'toolu_1', content: 'found it' },
      { role: 'assistant', content: 'Done: Find the answer.' },
    ]);
    expect(finish?.usage).toMatchObject({ promptTokens: 130, completionTokens: 12, cachedTokens: 100 });

    const kinds = (app.events.get(runId) ?? []).map((event) => event.kind);
    expect(kinds).toEqual([
      RunEventKind.Turn,
      RunEventKind.Output,
      RunEventKind.ToolCall,
      RunEventKind.ToolResult,
      RunEventKind.Turn,
      RunEventKind.Output,
      RunEventKind.Usage,
    ]);
    await shown(runId, 'Fake Claude Code');
    await shown(runId, 'PROMPT:Find the answer.');
    await vi.waitFor(() => expect(worker?.runs()).toEqual([]));
  });

  it('resumes the session the task last returned', async () => {
    const sessionId = '0190a5b2-0000-7000-8000-000000000001';
    const { runId, taskId } = queue('Carry on.', { harnessSession: sessionId });
    start();
    const finish = await finishOf(runId);

    const [args = []] = launches(taskId);
    expect(flagOf(args, '--resume')).toBe(sessionId);
    expect(args).not.toContain('--session-id');
    expect(finish).toMatchObject({ outcome: RunOutcome.Idle, harnessSession: sessionId });
  });

  it('types keys, resizes, and pastes steering into the running terminal', async () => {
    const { runId } = queue('hold on');
    start();
    await shown(runId, 'PROMPT:hold on');

    app.push({ type: ChannelMessageType.Resize, runId, cols: 100, rows: 30 });
    await shown(runId, 'SIZE:100x30');
    app.push({ type: ChannelMessageType.Keys, runId, data: Buffer.from('xy').toString('base64') });
    await shown(runId, 'KEYS:"xy"');
    app.push({ type: ChannelMessageType.Input, runId, text: 'Go on.' });
    const finish = await finishOf(runId);

    expect(finish?.outcome).toBe(RunOutcome.Idle);
    expect(finish?.messages[0]).toEqual({ role: 'user', content: 'Go on.' });
    expect(finish?.messages.at(-1)).toEqual({ role: 'assistant', content: 'Done: Go on.' });
  });

  it('kills Claude Code on cancel, finishes the run failed and tells the app its terminal closed', async () => {
    const { runId } = queue('hold everything');
    start();
    await shown(runId, 'PROMPT:hold everything');

    app.push({ type: ChannelMessageType.Cancel, runId });
    const finish = await finishOf(runId);

    expect(finish).toMatchObject({ outcome: RunOutcome.Failed, error: RunError.Cancelled });
    await vi.waitFor(() => expect(worker?.runs()).toEqual([]));
    await closed(runId);
  });

  it('finishes needs_you on a permission prompt, keeps the terminal open, and lets the next run take it over', async () => {
    const first = queue('Ask for permission.');
    start();
    const asked = await finishOf(first.runId);

    expect(asked).toMatchObject({ outcome: RunOutcome.NeedsYou });
    expect(asked?.messages.at(-1)).toEqual({ role: 'assistant', content: 'Claude needs your permission to use Bash' });

    app.push({ type: ChannelMessageType.Keys, runId: first.runId, data: Buffer.from('1').toString('base64') });
    await shown(first.runId, 'KEYS:"1"');

    const second = queue('Thanks, now finish.', {
      taskId: first.taskId,
      harnessSession: asked?.harnessSession ?? null,
    });
    app.push({ type: ChannelMessageType.Wake });
    const finish = await finishOf(second.runId);

    expect(finish).toMatchObject({ outcome: RunOutcome.Idle, harnessSession: asked?.harnessSession });
    expect(finish?.messages.at(-1)).toEqual({ role: 'assistant', content: 'Done: Thanks, now finish.' });
    expect(launches(first.taskId)).toHaveLength(1);
    await shown(second.runId, 'PROMPT:Thanks, now finish.');
  });

  it("keeps Claude Code open after an idle finish, and the task's next run pastes into it", async () => {
    const first = queue('Find the answer.');
    start();
    const answered = await finishOf(first.runId);
    expect(answered?.outcome).toBe(RunOutcome.Idle);

    // Still running: an attached person's keys reach it, and nothing said it closed.
    app.push({ type: ChannelMessageType.Keys, runId: first.runId, data: Buffer.from('z').toString('base64') });
    await shown(first.runId, 'KEYS:"z"');
    expect(app.terminalClosed).toEqual([]);

    const second = queue('Now the next step.', {
      taskId: first.taskId,
      harnessSession: answered?.harnessSession ?? null,
    });
    app.push({ type: ChannelMessageType.Wake });
    const finish = await finishOf(second.runId);

    expect(finish).toMatchObject({ outcome: RunOutcome.Idle, harnessSession: answered?.harnessSession });
    expect(finish?.messages.at(-1)).toEqual({ role: 'assistant', content: 'Done: Now the next step.' });
    expect(launches(first.taskId)).toHaveLength(1);
    await shown(second.runId, 'PROMPT:Now the next step.');
    expect(app.terminalClosed).toEqual([]);
  });

  it('stops a kept Claude Code once it has waited idleCloseMs, and tells the app', async () => {
    const { runId } = queue('Find the answer.');
    start({ idleCloseMs: 300 });
    await finishOf(runId);

    await closed(runId);
    expect(app.terminalClosed).toEqual([runId]);
  });

  it('stops the Claude Code kept longest when more than maxKeptSessions wait', async () => {
    const older = queue('First task.');
    const newer = queue('Second task.');
    start({ maxKeptSessions: 1 });
    await finishOf(older.runId);
    await finishOf(newer.runId);

    await closed(older.runId);
    app.push({ type: ChannelMessageType.Keys, runId: newer.runId, data: Buffer.from('k').toString('base64') });
    await shown(newer.runId, 'KEYS:"k"');
    expect(app.terminalClosed).toEqual([older.runId]);
  });

  it('stops a kept Claude Code on release, and every one when the worker stops', async () => {
    const released = queue('First task.');
    const kept = queue('Second task.');
    start();
    await finishOf(released.runId);
    await finishOf(kept.runId);

    app.push({ type: ChannelMessageType.Release, runId: released.runId });
    await closed(released.runId);
    expect(app.terminalClosed).toEqual([released.runId]);

    await worker?.stop();
    worker = undefined;
    expect(app.terminalClosed).toEqual([released.runId, kept.runId]);
  });
});
