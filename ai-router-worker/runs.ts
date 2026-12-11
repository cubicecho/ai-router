import { type ChildProcess, fork } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { RunEventInput } from '@cubicecho/agent-core';
import type { McpServerConfig } from '@cubicecho/agent-mcp-pool';
import { type Assignment, Harness, RunError, type RunFinish, RunOutcome } from '../protocol/worker.ts';
import type { ClaudeHarnessSettings, OpenCodeHarnessSettings, WorkerSettings } from './defaults.ts';
import { Delivery, type Doors } from './doors.ts';
import { type ClaudeHarness, createClaudeHarness } from './harness/claude.ts';
import type { HarnessReport, HarnessRun } from './harness/harness.ts';
import { FromChildType, fromChildSchema, type ToChild, ToChildType } from './harness/ipc.ts';
import { createOpenCodeHarness, type OpenCodeHarness } from './harness/opencode.ts';

/** The program each `agent-core` run's child runs. */
export const AGENT_CORE_HARNESS = fileURLToPath(new URL('./harness/agent-core.ts', import.meta.url));

/** What the run host is built with. */
export interface RunHostOptions {
  /** The app's doors. */
  doors: Doors;
  /** The working directory of every run. */
  root: string;
  /** The worker's own MCP servers, offered to every run beside the workspace's. */
  localServers: McpServerConfig[];
  /** The `claude` harness's executable and permission mode, when the worker offers it. */
  claude: { command: string; permissionMode: string; settings: ClaudeHarnessSettings } | null;
  /** The `opencode` harness's executable, when the worker offers it. */
  opencode: { command: string; settings: OpenCodeHarnessSettings } | null;
  /** Hears that a run ended, so a slot is free. */
  onFree: () => void;
  /** Event batching, the kill grace, the stop deadline. */
  settings: Pick<WorkerSettings, 'eventBatchSize' | 'eventFlushMs' | 'killGraceMs' | 'stopDeadlineMs'>;
}

/** The runs this worker holds, each a child process. */
export interface RunHost {
  /**
   * Starts a run's child. A harness this worker can't run is finished `failed` at once.
   *
   * @param assignment - The run.
   */
  start(assignment: Assignment): void;
  /**
   * Hands a run steering text.
   *
   * @param runId - The run.
   * @param text - The text.
   */
  input(runId: string, text: string): void;
  /**
   * Types an attached person's keys into a `claude` or `opencode` run's terminal.
   *
   * @param runId - The run, or a finished run whose Claude Code is still open.
   * @param data - The keys, as raw bytes.
   */
  keys(runId: string, data: Buffer): void;
  /**
   * Resizes a `claude` or `opencode` run's terminal.
   *
   * @param runId - The run, or a finished run whose Claude Code is still open.
   * @param cols - Columns.
   * @param rows - Rows.
   */
  resize(runId: string, cols: number, rows: number): void;
  /**
   * Kills a run's child. The run finishes `failed`, with the reason as its error.
   *
   * @param runId - The run.
   * @param reason - Why.
   */
  cancel(runId: string, reason: RunError): void;
  /**
   * Stops the terminal a finished `claude` or `opencode` run left open, unless a later run of its task is in it now.
   *
   * @param runId - The finished run.
   */
  release(runId: string): void;
  /**
   * Names the runs held now, as the hello says them.
   *
   * @returns Their ids.
   */
  ids(): string[];
  /**
   * Kills every child and finishes each run as `failed`, "worker stopped". A terminal kept open after its run is
   * stopped too, and the app told its terminal closed.
   *
   * @returns Resolves once each is finished, or the stop deadline passed.
   */
  stop(): Promise<void>;
}

/** One run the worker holds. */
interface HeldRun {
  harness: HarnessRun;
  /** Why the worker stopped it, when it did. */
  stoppedFor: RunError | undefined;
  /** Whether the app no longer has the run here, so nothing more is sent for it. */
  isGone: boolean;
  /** Resolves once its finish is sent, or given up. */
  done: Promise<void>;
}

/**
 * Runs one assignment on the `agent-core` harness, as a child process.
 *
 * @param assignment - The run.
 * @param how - The child's working directory, the worker's own servers, and how long the child gets after SIGTERM
 * before it is killed.
 * @param report - Hears its events and its end.
 * @returns The run.
 */
function startAgentCore(
  assignment: Assignment,
  how: { root: string; localServers: McpServerConfig[]; killGraceMs: number },
  report: HarnessReport,
): HarnessRun {
  const { root, localServers, killGraceMs } = how;
  const child: ChildProcess = fork(AGENT_CORE_HARNESS, [], {
    cwd: root,
    // Its own process group: a Ctrl-C reaches the worker, which then stops and reports each run.
    detached: true,
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  let finish: RunFinish | undefined;
  const send = (message: ToChild): void => {
    if (child.connected) {
      child.send(message);
    }
  };
  child.on('message', (raw: unknown) => {
    const parsed = fromChildSchema.safeParse(raw);
    if (!parsed.success) {
      console.warn(`[ai-router-worker] run ${assignment.runId}'s harness sent a message the worker can't read`);
      return;
    }
    const message = parsed.data;
    if (message.type === FromChildType.Event) {
      report.event(message.event);
    } else {
      finish = message.finish;
    }
  });
  child.once('error', (error) =>
    console.error(`[ai-router-worker] run ${assignment.runId}'s harness: ${error.message}`),
  );
  child.once('close', (code, signal) => {
    report.end(finish, `the harness exited with ${signal ?? `code ${code}`} before the run finished`);
  });
  send({ type: ToChildType.Start, assignment, localServers });
  return {
    input: (text) => send({ type: ToChildType.Input, text }),
    stop: () => {
      child.kill('SIGTERM');
      const force = setTimeout(() => child.kill('SIGKILL'), killGraceMs);
      force.unref();
      child.once('exit', () => clearTimeout(force));
    },
  };
}

/**
 * Starts the runs the worker claims, each as a child process, and reports them to the app.
 *
 * @param options - The doors, the working directory, the `claude` harness's setup, and the settings.
 * @returns The host.
 */
export function createRunHost(options: RunHostOptions): RunHost {
  const { doors, root, localServers, claude, opencode, onFree, settings } = options;
  const runs = new Map<string, HeldRun>();
  const claudeHarness: ClaudeHarness | undefined =
    claude === null
      ? undefined
      : createClaudeHarness({
          ...claude,
          root,
          localServers,
          postTerminal: doors.terminal,
          postTerminalClosed: doors.terminalClosed,
          killGraceMs: settings.killGraceMs,
        });
  const opencodeHarness: OpenCodeHarness | undefined =
    opencode === null
      ? undefined
      : createOpenCodeHarness({
          ...opencode,
          root,
          localServers,
          postTerminal: doors.terminal,
          postTerminalClosed: doors.terminalClosed,
          killGraceMs: settings.killGraceMs,
        });

  const eventQueue = (runId: string, held: HeldRun) => {
    let pending: RunEventInput[] = [];
    let timer: NodeJS.Timeout | undefined;
    let sending = Promise.resolve();
    const sendAll = async (): Promise<void> => {
      while (pending.length > 0 && !held.isGone) {
        const events = pending.splice(0, settings.eventBatchSize);
        const delivery = await doors.events(runId, { events });
        if (delivery === Delivery.RunGone) {
          console.warn(`[ai-router-worker] the app no longer has run ${runId}: stopping it`);
          held.isGone = true;
          held.harness.stop();
        }
      }
      pending = [];
    };
    const flush = (): Promise<void> => {
      clearTimeout(timer);
      timer = undefined;
      sending = sending.then(sendAll);
      return sending;
    };
    return {
      push: (event: RunEventInput): void => {
        pending.push(event);
        if (pending.length >= settings.eventBatchSize) {
          void flush();
        } else if (timer === undefined) {
          timer = setTimeout(() => void flush(), settings.eventFlushMs);
        }
      },
      drain: flush,
    };
  };

  const finishOf = (held: HeldRun, finish: RunFinish | undefined, why: string): RunFinish => {
    if (finish !== undefined) {
      return finish;
    }
    return { outcome: RunOutcome.Failed, error: held.stoppedFor ?? why, messages: [] };
  };

  const launch = (assignment: Assignment, report: HarnessReport): HarnessRun | undefined => {
    if (assignment.harness === Harness.AgentCore) {
      return startAgentCore(assignment, { root, localServers, killGraceMs: settings.killGraceMs }, report);
    }
    if (assignment.harness === Harness.OpenCode) {
      return opencodeHarness?.start(assignment, report);
    }
    return claudeHarness?.start(assignment, report);
  };

  const start = (assignment: Assignment): void => {
    const { runId } = assignment;
    if (runs.has(runId)) {
      console.warn(`[ai-router-worker] ignoring a second assignment of run ${runId}, which is still going here`);
      return;
    }
    let settle: (ending: { finish: RunFinish | undefined; why: string }) => void = () => undefined;
    // A promise settles once, so a harness that reports its end twice is heard once.
    const ending = new Promise<{ finish: RunFinish | undefined; why: string }>((resolve) => {
      settle = resolve;
    });
    const harness = launch(assignment, {
      event: (event) => events.push(event),
      end: (finish, why) => settle({ finish, why }),
    });
    if (harness === undefined) {
      const error = `this worker doesn't offer the ${assignment.harness} harness`;
      void doors.finish(runId, { outcome: RunOutcome.Failed, error, messages: [] }).finally(onFree);
      return;
    }
    const held: HeldRun = { harness, stoppedFor: undefined, isGone: false, done: Promise.resolve() };
    const events = eventQueue(runId, held);
    held.done = ending
      .then(async ({ finish, why }) => {
        const result = finishOf(held, finish, why);
        await events.drain();
        if (held.isGone) {
          return;
        }
        const outcome = result.outcome === RunOutcome.Failed ? `failed: ${result.error}` : result.outcome;
        console.log(`[ai-router-worker] run ${runId} ${outcome}`);
        await doors.finish(runId, result);
      })
      .finally(() => {
        runs.delete(runId);
        onFree();
      });
    runs.set(runId, held);
    console.log(`[ai-router-worker] run ${runId} started: task ${assignment.taskId} in ${assignment.workspace}`);
  };

  const cancel = (runId: string, reason: RunError): void => {
    const held = runs.get(runId);
    if (held === undefined) {
      return;
    }
    held.stoppedFor ??= reason;
    held.harness.stop();
  };

  return {
    start,
    input: (runId, text) => {
      const held = runs.get(runId);
      if (held === undefined) {
        console.warn(`[ai-router-worker] ignoring input for run ${runId}, which this worker doesn't hold`);
        return;
      }
      held.harness.input(text);
    },
    keys: (runId, data) => {
      const isTyped = claudeHarness?.keys(runId, data) === true || opencodeHarness?.keys(runId, data) === true;
      if (!isTyped) {
        console.warn(`[ai-router-worker] ignoring keys for run ${runId}, which has no terminal here`);
      }
    },
    resize: (runId, cols, rows) => {
      if (claudeHarness?.resize(runId, cols, rows) !== true) {
        opencodeHarness?.resize(runId, cols, rows);
      }
    },
    cancel,
    release: (runId) => {
      if (claudeHarness?.release(runId) !== true) {
        opencodeHarness?.release(runId);
      }
    },
    ids: () => [...runs.keys()],
    stop: async () => {
      const going = [...runs.entries()];
      for (const [runId] of going) {
        cancel(runId, RunError.WorkerStopped);
      }
      const closed = [claudeHarness?.stop(), opencodeHarness?.stop()];
      const deadline = delay(settings.stopDeadlineMs, undefined, { ref: false });
      await Promise.race([Promise.all([...going.map(([, held]) => held.done), ...closed]), deadline]);
    },
  };
}
