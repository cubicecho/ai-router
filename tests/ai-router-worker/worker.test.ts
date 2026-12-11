import { setTimeout as delay } from 'node:timers/promises';
import type { WorkerConfig } from '../../ai-router-worker/config.ts';
import { type RunningWorker, startWorker } from '../../ai-router-worker/worker.ts';
import { ChannelMessageType, Harness, RunError, RunOutcome } from '../../protocol/worker.ts';
import { type FakeApp, startFakeApp, streamAnswer } from './fake-app.ts';

/** How long a run's child may take to start and answer. */
const RUN_TIMEOUT_MS = 10_000;
/** How long the first model call waits, so steering sent meanwhile reaches the child first. */
const STEER_WAIT_MS = 300;

const SETTINGS = {
  reconnectMinMs: 50,
  reconnectMaxMs: 200,
  eventFlushMs: 10,
  sendRetryMs: 10,
  killGraceMs: 500,
  stopDeadlineMs: 5_000,
};

let app: FakeApp;
let worker: RunningWorker | undefined;

/**
 * Starts a worker against the fake app.
 *
 * @returns The worker.
 */
function start(): RunningWorker {
  const config: WorkerConfig = {
    appUrl: app.url,
    name: 'test-worker',
    machine: 'test-machine',
    workspaces: null,
    maxRuns: 1,
    root: process.cwd(),
    harnesses: [{ name: Harness.AgentCore, models: [] }],
    claude: null,
    opencode: null,
    localServers: [],
    version: '0.0.0-test',
  };
  worker = startWorker(config, { settings: SETTINGS });
  return worker;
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

beforeEach(async () => {
  app = await startFakeApp();
});

afterEach(async () => {
  await worker?.stop();
  worker = undefined;
  await app.close();
});

describe('the worker', () => {
  it('says hello, claims on wake, reports events and finishes idle', async () => {
    start();
    await vi.waitFor(() => expect(app.hellos).toHaveLength(1));
    expect(app.hellos[0]).toMatchObject({
      name: 'test-worker',
      machine: 'test-machine',
      workspaces: null,
      maxConcurrentRuns: 1,
      runs: [],
      harnesses: [{ name: Harness.AgentCore, models: [] }],
    });

    const { runId } = app.queue();
    app.push({ type: ChannelMessageType.Wake });
    const finish = await finishOf(runId);

    expect(finish).toMatchObject({ outcome: RunOutcome.Idle });
    expect(finish?.messages.at(-1)).toMatchObject({ role: 'assistant', content: 'Hello there' });
    expect(finish?.usage?.totalTokens).toBe(12);
    const said = (app.events.get(runId) ?? []).map((event) => event.text ?? '').join('');
    expect(said).toContain('Hello there');
  });

  it('puts steering text into the next model call', async () => {
    app.model = async (_request, response) => {
      if (app.modelCalls.length === 1) {
        app.push({ type: ChannelMessageType.Input, runId, text: 'Say it in French.' });
        await delay(STEER_WAIT_MS);
        streamAnswer(response, 'Hello');
        return;
      }
      streamAnswer(response, 'Bonjour');
    };
    const { runId } = app.queue();
    start();
    const finish = await finishOf(runId);

    expect(app.modelCalls).toHaveLength(2);
    expect(app.modelCalls[1]?.messages.at(-1)).toMatchObject({ role: 'user', content: 'Say it in French.' });
    expect(finish?.outcome).toBe(RunOutcome.Idle);
    expect(finish?.messages.map((message) => message.content)).toEqual(['Hello', 'Say it in French.', 'Bonjour']);
  });

  it('kills the child on cancel and finishes the run failed', async () => {
    let isModelCallClosed = false;
    app.model = (_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.on('close', () => {
        isModelCallClosed = true;
      });
    };
    const { runId } = app.queue();
    start();
    await vi.waitFor(() => expect(app.modelCalls).toHaveLength(1), { timeout: RUN_TIMEOUT_MS });

    app.push({ type: ChannelMessageType.Cancel, runId });
    const finish = await finishOf(runId);

    expect(finish).toMatchObject({ outcome: RunOutcome.Failed, error: RunError.Cancelled });
    await vi.waitFor(() => expect(isModelCallClosed).toBe(true));
    await vi.waitFor(() => expect(worker?.runs()).toEqual([]));
  });

  it('says hello again with the runs it holds when the channel comes back', async () => {
    app.model = (_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
    };
    const { runId } = app.queue();
    start();
    await vi.waitFor(() => expect(app.modelCalls).toHaveLength(1), { timeout: RUN_TIMEOUT_MS });

    app.dropChannels();
    await vi.waitFor(() => expect(app.hellos).toHaveLength(2));
    expect(app.hellos[1]?.runs).toEqual([runId]);

    await worker?.stop();
    expect(app.finishes.get(runId)).toMatchObject({ outcome: RunOutcome.Failed, error: RunError.WorkerStopped });
  });
});
