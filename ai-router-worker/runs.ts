import { type ChildProcess, fork } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { RunEventInput } from '@cubicecho/agent-core';
import { type Assignment, Harness, RunError, type RunFinish, RunOutcome } from '../protocol/worker.ts';
import type { WorkerSettings } from './defaults.ts';
import { Delivery, type Doors } from './doors.ts';
import { FromChildType, fromChildSchema, type ToChild, ToChildType } from './harness/ipc.ts';

/** The program each `agent-core` run's child runs. */
export const AGENT_CORE_HARNESS = fileURLToPath(new URL('./harness/agent-core.ts', import.meta.url));

/** What the run host is built with. */
export interface RunHostOptions {
  /** The app's doors. */
  doors: Doors;
  /** The working directory of every run. */
  root: string;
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
   * Kills a run's child. The run finishes `failed`, with the reason as its error.
   *
   * @param runId - The run.
   * @param reason - Why.
   */
  cancel(runId: string, reason: RunError): void;
  /**
   * Names the runs held now, as the hello says them.
   *
   * @returns Their ids.
   */
  ids(): string[];
  /**
   * Kills every child and finishes each run as `failed`, "worker stopped".
   *
   * @returns Resolves once each is finished, or the stop deadline passed.
   */
  stop(): Promise<void>;
}

/** One run the worker holds. */
interface HeldRun {
  child: ChildProcess;
  /** How the child said the run ended, once it has. */
  finish: RunFinish | undefined;
  /** Why the worker stopped it, when it did. */
  stoppedFor: RunError | undefined;
  /** Whether the app no longer has the run here, so nothing more is sent for it. */
  isGone: boolean;
  /** Resolves once its finish is sent, or given up. */
  done: Promise<void>;
}

/**
 * Starts the runs the worker claims, each as a child process, and reports them to the app.
 *
 * @param options - The doors, the working directory, and the settings.
 * @returns The host.
 */
export function createRunHost(options: RunHostOptions): RunHost {
  const { doors, root, onFree, settings } = options;
  const runs = new Map<string, HeldRun>();

  const kill = (child: ChildProcess): void => {
    child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), settings.killGraceMs);
    force.unref();
    child.once('exit', () => clearTimeout(force));
  };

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
          kill(held.child);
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

  const finishOf = (held: HeldRun, code: number | null, signal: NodeJS.Signals | null): RunFinish => {
    if (held.finish !== undefined) {
      return held.finish;
    }
    const error = held.stoppedFor ?? `the harness exited with ${signal ?? `code ${code}`} before the run finished`;
    return { outcome: RunOutcome.Failed, error, messages: [] };
  };

  const send = (held: HeldRun, message: ToChild): void => {
    if (held.child.connected) {
      held.child.send(message);
    }
  };

  const start = (assignment: Assignment): void => {
    const { runId } = assignment;
    if (runs.has(runId)) {
      console.warn(`[ai-router-worker] ignoring a second assignment of run ${runId}, which is still going here`);
      return;
    }
    if (assignment.harness !== Harness.AgentCore) {
      const error = `this worker can't run the ${assignment.harness} harness yet`;
      void doors.finish(runId, { outcome: RunOutcome.Failed, error, messages: [] }).finally(onFree);
      return;
    }
    const child = fork(AGENT_CORE_HARNESS, [], {
      cwd: root,
      // Its own process group: a Ctrl-C reaches the worker, which then stops and reports each run.
      detached: true,
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    const held: HeldRun = { child, finish: undefined, stoppedFor: undefined, isGone: false, done: Promise.resolve() };
    const events = eventQueue(runId, held);
    runs.set(runId, held);
    console.log(`[ai-router-worker] run ${runId} started: task ${assignment.taskId} in ${assignment.space}`);

    child.on('message', (raw: unknown) => {
      const parsed = fromChildSchema.safeParse(raw);
      if (!parsed.success) {
        console.warn(`[ai-router-worker] run ${runId}'s harness sent a message the worker can't read`);
        return;
      }
      const message = parsed.data;
      if (message.type === FromChildType.Event) {
        events.push(message.event);
      } else {
        held.finish = message.finish;
      }
    });
    held.done = new Promise<void>((resolve) => {
      child.once('error', (error) => console.error(`[ai-router-worker] run ${runId}'s harness: ${error.message}`));
      child.once('close', (code, signal) => {
        const finish = finishOf(held, code, signal);
        void events
          .drain()
          .then(async () => {
            if (held.isGone) {
              return;
            }
            const result = finish.outcome === RunOutcome.Failed ? `failed: ${finish.error}` : finish.outcome;
            console.log(`[ai-router-worker] run ${runId} ${result}`);
            await doors.finish(runId, finish);
          })
          .finally(() => {
            runs.delete(runId);
            resolve();
            onFree();
          });
      });
    });
    send(held, { type: ToChildType.Start, assignment });
  };

  const cancel = (runId: string, reason: RunError): void => {
    const held = runs.get(runId);
    if (held === undefined) {
      return;
    }
    held.stoppedFor ??= reason;
    kill(held.child);
  };

  return {
    start,
    input: (runId, text) => {
      const held = runs.get(runId);
      if (held === undefined) {
        console.warn(`[ai-router-worker] ignoring input for run ${runId}, which this worker doesn't hold`);
        return;
      }
      send(held, { type: ToChildType.Input, text });
    },
    cancel,
    ids: () => [...runs.keys()],
    stop: async () => {
      const going = [...runs.entries()];
      for (const [runId] of going) {
        cancel(runId, RunError.WorkerStopped);
      }
      const deadline = delay(settings.stopDeadlineMs, undefined, { ref: false });
      await Promise.race([Promise.all(going.map(([, held]) => held.done)), deadline]);
    },
  };
}
