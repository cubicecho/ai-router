import type { DB } from '../db/client.ts';
import type { Task } from '../db/tables/tasks.ts';
import {
  TASK_DEFAULTS,
  type TaskSettings,
  TERMINAL_DEFAULTS,
  type TerminalSettings,
  WORKER_DEFAULTS,
  type WorkerSettings,
} from '../defaults.ts';
import { endWorkerRuns, RunEnd } from '../runs/report.ts';
import { createTerminalBuffers, type TerminalBuffers } from '../runs/terminals.ts';
import { createWorkerRegistry, type WorkerRegistry } from '../workers/registry.ts';
import { createLiveBus, type LiveBus, topics } from './live.ts';

/**
 * What tasks, runs and workers share in one process: the database, the live bus, the open channels, and where workers
 * reach the app. `index.ts` makes one and hands it to `createApp`; GraphQL resolvers read it as `ctx.tasks`.
 */
export interface TaskRuntime {
  db: DB;
  live: LiveBus;
  workers: WorkerRegistry;
  /** Each run's terminal output, for Attach. */
  terminals: TerminalBuffers;
  /** The app as workers reach it, with no trailing slash. */
  publicUrl: string;
  workerSettings: Readonly<WorkerSettings>;
  taskSettings: Readonly<TaskSettings>;
  terminalSettings: Readonly<TerminalSettings>;
  /** Clears the grace timers, closes the channels, and ends every subscription and attached terminal, at shutdown. */
  stop(): void;
}

/** What a runtime is built from. */
export interface TaskRuntimeOptions {
  db: DB;
  /** The app as workers reach it: `AI_ROUTER_PUBLIC_URL`. */
  publicUrl: string;
  /** Settings that replace `WORKER_DEFAULTS`, such as a short grace in tests. */
  workerSettings?: Partial<WorkerSettings>;
  /** Settings that replace `TASK_DEFAULTS`. */
  taskSettings?: Partial<TaskSettings>;
  /** Settings that replace `TERMINAL_DEFAULTS`. */
  terminalSettings?: Partial<TerminalSettings>;
}

/**
 * Builds the runtime, with no worker online.
 *
 * @param options - The database, the public URL and any settings to change.
 * @returns The runtime.
 */
export function createTaskRuntime(options: TaskRuntimeOptions): TaskRuntime {
  const live = createLiveBus();
  const workerSettings = { ...WORKER_DEFAULTS, ...options.workerSettings };
  const terminalSettings = { ...TERMINAL_DEFAULTS, ...options.terminalSettings };
  const runtime: TaskRuntime = {
    db: options.db,
    live,
    publicUrl: options.publicUrl.replace(/\/+$/, ''),
    workerSettings,
    taskSettings: { ...TASK_DEFAULTS, ...options.taskSettings },
    terminalSettings,
    terminals: createTerminalBuffers(terminalSettings),
    workers: createWorkerRegistry({
      live,
      graceMs: workerSettings.reconnectGraceMs,
      onGone: (workerId) => {
        endWorkerRuns(runtime, workerId, RunEnd.WorkerGone).catch((error: unknown) =>
          console.error(`[workers] could not end the runs of worker ${workerId}: ${String(error)}`),
        );
      },
    }),
    stop: () => {
      runtime.workers.stop();
      runtime.terminals.stop();
      live.endAll();
    },
  };
  return runtime;
}

/**
 * Tells the task's space that it changed.
 *
 * @param runtime - The runtime.
 * @param task - The task as it is now.
 */
export function publishTask(runtime: TaskRuntime, task: Task): void {
  runtime.live.publish(topics.tasksOf(task.spaceId), task);
}
