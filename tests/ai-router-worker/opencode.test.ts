import { mkdtempSync, rmSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RunEventKind } from '@cubicecho/agent-core';
import { findOnPath, type WorkerConfig } from '../../ai-router-worker/config.ts';
import { KEPT_TERMINAL_DEFAULTS, type KeptTerminalSettings } from '../../ai-router-worker/defaults.ts';
import { type RunningWorker, startWorker } from '../../ai-router-worker/worker.ts';
import {
  type Assignment,
  ChannelMessageType,
  type ChatMessage,
  Harness,
  RunError,
  RunOutcome,
} from '../../protocol/worker.ts';
import { type FakeApp, startFakeApp, streamAnswer } from './fake-app.ts';

// The `opencode` harness against the real opencode binary, with the fake app as its `/v1` and MCP door. Skipped where
// opencode is not on PATH.

/** The real binary, when this machine has it. */
const OPENCODE = findOnPath('opencode', process.env.PATH ?? '');
/** How long a run may take: the worker starts `opencode serve` at its first run. */
const RUN_TIMEOUT_MS = 30_000;

const SETTINGS = {
  reconnectMinMs: 50,
  reconnectMaxMs: 200,
  eventFlushMs: 10,
  sendRetryMs: 10,
  killGraceMs: 1_000,
  stopDeadlineMs: 8_000,
};

/** A chat completion request as opencode sends it. */
interface ModelCall {
  messages: ChatMessage[];
  tools?: { function: { name: string } }[];
}

let app: FakeApp;
let worker: RunningWorker | undefined;
let root: string;

/**
 * Streams a call of one tool as an OpenAI-compatible chat completion.
 *
 * @param response - The response to write.
 * @param name - The tool.
 * @param args - Its arguments.
 */
function streamToolCall(response: ServerResponse, name: string, args: object): void {
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  const chunk = (delta: object, finishReason: string | null): string =>
    `data: ${JSON.stringify({
      id: 'chatcmpl-1',
      object: 'chat.completion.chunk',
      created: 0,
      model: 'fake',
      choices: [{ index: 0, delta, finish_reason: finishReason }],
    })}\n\n`;
  const call = { index: 0, id: 'call_1', type: 'function', function: { name, arguments: JSON.stringify(args) } };
  response.write(chunk({ role: 'assistant', tool_calls: [call] }, null));
  response.write(chunk({}, 'tool_calls'));
  response.end('data: [DONE]\n\n');
}

/**
 * Starts a worker that offers `opencode`, the real one.
 *
 * @param kept - How long and how many attached TUIs it keeps open between runs.
 * @returns The worker.
 */
function start(kept: Partial<KeptTerminalSettings> = {}): RunningWorker {
  const config: WorkerConfig = {
    appUrl: app.url,
    name: 'test-worker',
    machine: 'test-machine',
    workspaces: null,
    maxRuns: 1,
    root,
    harnesses: [{ name: Harness.OpenCode, models: [] }],
    claude: null,
    opencode: { command: OPENCODE ?? 'opencode', kept: { ...KEPT_TERMINAL_DEFAULTS, ...kept } },
    localServers: [],
    version: '0.0.0-test',
  };
  worker = startWorker(config, { settings: SETTINGS, opencodeSettings: { terminalFlushMs: 20 } });
  return worker;
}

/**
 * Queues an `opencode` task.
 *
 * @param messages - The task's conversation.
 * @param overrides - Fields of the assignment to change.
 * @returns The assignment.
 */
function queue(messages: ChatMessage[], overrides: Partial<Assignment> = {}): Assignment {
  return app.queue(messages, { harness: Harness.OpenCode, model: 'fake/model-1', ...overrides });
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
    { timeout: RUN_TIMEOUT_MS, interval: 50 },
  );
}

/**
 * The calls opencode made to the model, as it sent them.
 *
 * @returns The calls.
 */
function modelCalls(): ModelCall[] {
  return app.modelCalls as ModelCall[];
}

/**
 * The system messages of a model call.
 *
 * @param call - The call.
 * @returns Their contents.
 */
function systemOf(call: ModelCall | undefined): unknown[] {
  return (call?.messages ?? []).filter((message) => message.role === 'system').map((message) => message.content);
}

/** Wakes the worker to claim what was queued. */
function wake(): void {
  app.push({ type: ChannelMessageType.Wake });
}

/**
 * Runs a task with someone attached: the model waits until the TUI shows the run's message, then answers.
 *
 * @param text - The newest user message, which the TUI shows.
 * @param overrides - Fields of the assignment to change.
 * @returns The assignment and its finish.
 */
async function runAttached(text: string, overrides: Partial<Assignment> = {}) {
  let answer: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  app.model = async (_request, response) => {
    await held;
    streamAnswer(response, 'Done');
  };
  const calls = app.modelCalls.length;
  const assignment = queue([{ role: 'user', content: text }], overrides);
  wake();
  await vi.waitFor(() => expect(app.modelCalls.length).toBe(calls + 1), { timeout: RUN_TIMEOUT_MS });
  app.push({ type: ChannelMessageType.Resize, runId: assignment.runId, cols: 100, rows: 30 });
  await shown(assignment.runId, text);
  answer();
  const finish = await finishOf(assignment.runId);
  expect(finish).toMatchObject({ outcome: RunOutcome.Idle });
  return { assignment, finish };
}

/**
 * Waits for a run's terminal to show a text.
 *
 * @param runId - The run.
 * @param text - The text.
 */
async function shown(runId: string, text: string): Promise<void> {
  await vi.waitFor(() => expect(app.terminal.get(runId) ?? '').toContain(text), {
    timeout: RUN_TIMEOUT_MS,
    interval: 50,
  });
}

/**
 * Waits for the worker to say a run's terminal closed.
 *
 * @param runId - The run its output went to last.
 */
async function closed(runId: string): Promise<void> {
  await vi.waitFor(() => expect(app.terminalClosed).toContain(runId), { timeout: RUN_TIMEOUT_MS });
}

describe.skipIf(OPENCODE === undefined)('the opencode harness', () => {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'opencode-worker-'));
  });

  beforeEach(async () => {
    app = await startFakeApp();
    start();
    await vi.waitFor(() => expect(app.hellos.length).toBeGreaterThan(0), { timeout: RUN_TIMEOUT_MS });
  });

  afterEach(async () => {
    await worker?.stop();
    worker = undefined;
    await app.close();
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it(
    "runs a task to idle with only the workspace tools, the run's system prompt alone, its answer, usage and session",
    async () => {
      expect(app.hellos[0]?.harnesses).toEqual([{ name: Harness.OpenCode, models: [] }]);
      app.model = (_request, response) => streamAnswer(response, 'Hello there');
      const assignment = queue([{ role: 'user', content: 'Say hello.' }]);
      wake();
      const finish = await finishOf(assignment.runId);
      expect(finish).toMatchObject({
        outcome: RunOutcome.Idle,
        messages: [{ role: 'assistant', content: 'Hello there' }],
        usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 },
      });
      expect(finish?.harnessSession).toMatch(/^ses/);
      const [call] = modelCalls();
      // opencode's own tools are denied; its question tool is the one it keeps.
      expect(call?.tools?.map((tool) => tool.function.name)).toEqual(['question']);
      // The run's system prompt is the whole of it: not opencode's coding-agent prompt, its model, date or environment.
      expect(systemOf(call)).toEqual(['Be brief.']);
      expect(JSON.stringify(call?.messages)).not.toMatch(/OpenCode|# Your Model|<env>/);
      const kinds = (app.events.get(assignment.runId) ?? []).map((event) => event.kind);
      expect(kinds).toEqual(expect.arrayContaining([RunEventKind.Turn, RunEventKind.Output, RunEventKind.Usage]));
    },
    RUN_TIMEOUT_MS * 2,
  );

  it(
    "resumes the task's session on its next run, sending only the new message",
    async () => {
      app.model = (_request, response) => streamAnswer(response, `Answer ${app.modelCalls.length}`);
      const first = queue([{ role: 'user', content: 'One.' }]);
      wake();
      const done = await finishOf(first.runId);
      const next = queue(
        [
          { role: 'user', content: 'One.' },
          { role: 'assistant', content: 'Answer 1' },
          { role: 'user', content: 'Two.' },
        ],
        { taskId: first.taskId, harnessSession: done?.harnessSession ?? null },
      );
      wake();
      const finish = await finishOf(next.runId);
      expect(finish).toMatchObject({
        outcome: RunOutcome.Idle,
        messages: [{ role: 'assistant', content: 'Answer 2' }],
        harnessSession: done?.harnessSession,
      });
      expect(systemOf(modelCalls()[1])).toEqual(['Be brief.']);
      const spoken = modelCalls()[1]?.messages.filter((message) => message.role !== 'system');
      expect(spoken?.map((message) => [message.role, message.content])).toEqual([
        ['user', 'One.'],
        ['assistant', 'Answer 1'],
        ['user', 'Two.'],
      ]);
    },
    RUN_TIMEOUT_MS * 2,
  );

  it(
    'sends no system prompt at all for a run that has none, on its first run and its next',
    async () => {
      app.model = (_request, response) => streamAnswer(response, 'Fine');
      const first = queue([{ role: 'user', content: 'One.' }], { systemPrompt: null });
      wake();
      const done = await finishOf(first.runId);
      const next = queue(
        [
          { role: 'user', content: 'One.' },
          { role: 'assistant', content: 'Fine' },
          { role: 'user', content: 'Two.' },
        ],
        { taskId: first.taskId, harnessSession: done?.harnessSession ?? null, systemPrompt: null },
      );
      wake();
      expect(await finishOf(next.runId)).toMatchObject({ outcome: RunOutcome.Idle });
      expect(modelCalls()).toHaveLength(2);
      for (const call of modelCalls()) {
        expect(systemOf(call)).toEqual([]);
        expect(JSON.stringify(call.messages)).not.toMatch(/OpenCode|# Your Model|<env>/);
      }
    },
    RUN_TIMEOUT_MS * 2,
  );

  it(
    'replays the conversation into a new session when it has none',
    async () => {
      app.model = (_request, response) => streamAnswer(response, 'Picked up');
      const assignment = queue([
        { role: 'user', content: 'One.' },
        { role: 'assistant', content: 'Answer 1' },
        { role: 'user', content: 'Two.' },
      ]);
      wake();
      expect(await finishOf(assignment.runId)).toMatchObject({ outcome: RunOutcome.Idle });
      const user = modelCalls()[0]?.messages.find((message) => message.role === 'user');
      expect(user?.content).toBe('The conversation so far:\n\nUser: One.\n\nYou: Answer 1\n\nUser: Two.');
    },
    RUN_TIMEOUT_MS * 2,
  );

  it(
    'ends needs_you on a question, and the next run answers it',
    async () => {
      app.model = (request, response) => {
        const isAnswered = request.messages.at(-1)?.role === 'tool';
        if (isAnswered) {
          streamAnswer(response, 'Red it is');
          return;
        }
        streamToolCall(response, 'question', {
          questions: [{ question: 'Which colour?', header: 'Colour', options: [{ label: 'Red', description: 'red' }] }],
        });
      };
      const asked = queue([{ role: 'user', content: 'Pick a colour with me.' }]);
      wake();
      const waiting = await finishOf(asked.runId);
      expect(waiting).toMatchObject({ outcome: RunOutcome.NeedsYou });
      expect(waiting?.messages.at(-1)).toEqual({ role: 'assistant', content: 'Which colour?' });

      const answer = queue(
        [
          { role: 'user', content: 'Pick a colour with me.' },
          { role: 'assistant', content: 'Which colour?' },
          { role: 'user', content: 'Red, please' },
        ],
        { taskId: asked.taskId, harnessSession: waiting?.harnessSession ?? null },
      );
      wake();
      expect(await finishOf(answer.runId)).toMatchObject({
        outcome: RunOutcome.Idle,
        messages: [{ role: 'assistant', content: 'Red it is' }],
      });
      expect(String(modelCalls().at(-1)?.messages.at(-1)?.content)).toContain('Red, please');
    },
    RUN_TIMEOUT_MS * 2,
  );

  it(
    'steers a running turn with input',
    async () => {
      let isHeld = true;
      app.model = async (request, response) => {
        if (isHeld) {
          isHeld = false;
          await new Promise((resolve) => setTimeout(resolve, 1_500));
        }
        streamAnswer(response, `Seen ${request.messages.filter((message) => message.role === 'user').length}`);
      };
      const assignment = queue([{ role: 'user', content: 'Start.' }]);
      wake();
      await vi.waitFor(() => expect(app.modelCalls.length).toBe(1), { timeout: RUN_TIMEOUT_MS });
      app.push({ type: ChannelMessageType.Input, runId: assignment.runId, text: 'Also this.' });
      const finish = await finishOf(assignment.runId);
      expect(finish?.outcome).toBe(RunOutcome.Idle);
      expect(finish?.messages).toContainEqual({ role: 'user', content: 'Also this.' });
      const inputs = (app.events.get(assignment.runId) ?? []).filter((event) => event.kind === RunEventKind.Input);
      expect(inputs).toMatchObject([{ text: 'Also this.' }]);
    },
    RUN_TIMEOUT_MS * 2,
  );

  it(
    'interrupts a run that is cancelled',
    async () => {
      app.model = async (_request, response) => {
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        if (!response.destroyed) {
          streamAnswer(response, 'Too late');
        }
      };
      const assignment = queue([{ role: 'user', content: 'Take your time.' }]);
      wake();
      await vi.waitFor(() => expect(app.modelCalls.length).toBe(1), { timeout: RUN_TIMEOUT_MS });
      app.push({ type: ChannelMessageType.Cancel, runId: assignment.runId });
      expect(await finishOf(assignment.runId)).toMatchObject({
        outcome: RunOutcome.Failed,
        error: RunError.Cancelled,
      });
    },
    RUN_TIMEOUT_MS * 2,
  );

  it(
    "keeps opencode's terminal open after the run, and the task's next run takes it over",
    async () => {
      const first = await runAttached('Wait for me.');
      // Kept: an attached person's keys still reach it, and nothing said it closed.
      app.push({
        type: ChannelMessageType.Keys,
        runId: first.assignment.runId,
        data: Buffer.from('x').toString('base64'),
      });
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(app.terminalClosed).toEqual([]);

      app.model = (_request, response) => streamAnswer(response, 'Again');
      const next = queue(
        [
          { role: 'user', content: 'Wait for me.' },
          { role: 'assistant', content: 'Done' },
          { role: 'user', content: 'Once more.' },
        ],
        { taskId: first.assignment.taskId, harnessSession: first.finish?.harnessSession ?? null },
      );
      wake();
      expect(await finishOf(next.runId)).toMatchObject({ outcome: RunOutcome.Idle });
      // The same TUI draws the next run, its output now under that run, with no attach of its own.
      await shown(next.runId, 'Once more.');
      expect(app.terminalClosed).toEqual([]);
    },
    RUN_TIMEOUT_MS * 3,
  );

  it(
    'closes a kept terminal when the app releases its run, and tells the app',
    async () => {
      const { assignment } = await runAttached('Wait for me.');
      expect(app.terminalClosed).toEqual([]);
      app.push({ type: ChannelMessageType.Release, runId: assignment.runId });
      await closed(assignment.runId);
      expect(app.terminalClosed).toEqual([assignment.runId]);
    },
    RUN_TIMEOUT_MS * 2,
  );

  it(
    'closes a kept terminal once it has waited idleCloseMs',
    async () => {
      await worker?.stop();
      start({ idleCloseMs: 1_000 });
      const { assignment } = await runAttached('Wait for me.');
      await closed(assignment.runId);
      expect(app.terminalClosed).toEqual([assignment.runId]);
    },
    RUN_TIMEOUT_MS * 2,
  );

  it(
    'closes the terminal kept longest when more than maxKeptSessions wait',
    async () => {
      await worker?.stop();
      start({ maxKeptSessions: 1 });
      const older = await runAttached('First task.');
      const newer = await runAttached('Second task.');
      await closed(older.assignment.runId);
      expect(app.terminalClosed).toEqual([older.assignment.runId]);
      expect(newer.assignment.taskId).not.toBe(older.assignment.taskId);
    },
    RUN_TIMEOUT_MS * 3,
  );
});
