import { type RunEvent, type RunEventInput, stamp } from '@cubicecho/agent-core';
import { and, asc, desc, eq, gt } from 'drizzle-orm';
import type { RunUsage } from '../../protocol/worker.ts';
import { runEvents } from '../db/tables/run-events.ts';
import { type Run, runs } from '../db/tables/runs.ts';
import { type Task, tasks } from '../db/tables/tasks.ts';
import { RunStatus } from '../runs/vocabulary.ts';
import { type RunEventRow, topics } from '../tasks/live.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
import { TaskStatus } from '../tasks/vocabulary.ts';

// Following a task's run for a caller: each of its events once, in order, as it is stored, until it ends. The stored
// events are the truth and the live bus says when to look: an event heard right after the last one sent is sent as it
// is, and anything else (a gap, a new run, a task that changed) is read from the database. Listening starts before the
// first read, so nothing stored between a claim and the follow is missed.

/** What a follow waits for. */
export const FollowUntil = {
  /** One run's end: the run it starts on, or the first one claimed. */
  Run: 'run',
  /** The task settling: waiting for a person, or ended. A run that fails and is queued again is followed onto the next. */
  Task: 'task',
} as const;
export type FollowUntil = (typeof FollowUntil)[keyof typeof FollowUntil];

/** The statuses a task waits in for a person or has ended in. */
const SETTLED: ReadonlySet<TaskStatus> = new Set([
  TaskStatus.Idle,
  TaskStatus.NeedsYou,
  TaskStatus.Done,
  TaskStatus.Failed,
  TaskStatus.Cancelled,
]);
/** The statuses a task can reach with no run: stopped or closed before a worker claimed it. */
const ENDED_UNCLAIMED: ReadonlySet<TaskStatus> = new Set([TaskStatus.Done, TaskStatus.Cancelled]);

/** The run a follow ended on, as an answer is built from it. */
export interface FollowedRun {
  id: string;
  status: string;
  error: string | null;
  usage: RunUsage | null;
}

/** How a follow can end. */
export const FollowEnd = {
  /** The run ended, or the task settled. */
  Ended: 'ended',
  /** The wait ran out; the task goes on. */
  TimedOut: 'timed-out',
  /** The caller left; the task goes on. */
  Left: 'left',
  /** The task was deleted. */
  Gone: 'gone',
} as const;
export type FollowEnd = (typeof FollowEnd)[keyof typeof FollowEnd];

/** How a follow ended. */
export type Followed =
  /** The run ended, or the task settled. `run` is the last one followed, if any was claimed. */
  | { end: typeof FollowEnd.Ended; task: Task; run: FollowedRun | undefined }
  /** The wait ran out; the task goes on. */
  | { end: typeof FollowEnd.TimedOut }
  /** The caller left; the task goes on. */
  | { end: typeof FollowEnd.Left }
  /** The task was deleted. */
  | { end: typeof FollowEnd.Gone };

/** What a follow follows, and who hears it. */
export interface FollowOptions {
  taskId: string;
  workspaceId: string;
  until: FollowUntil;
  /** The run to start on, and the seq its events are sent after. Left out, the first run claimed from now on. */
  from?: { runId: string; afterSeq: number };
  /** A run not to follow: the task's latest before a continuation queued it again, whose events are old. */
  skipRunId?: string | null;
  /** How long to wait for the end. Left out, as long as the caller stays. */
  timeoutMs?: number;
  /** The caller leaving. */
  signal: AbortSignal;
  /** Told once, when the first run is known: claimed, or the one it started on. */
  onRun?: (runId: string) => void;
  /** Told each event, once, in order. */
  onEvent: (event: RunEvent) => void;
}

/**
 * A stored run event as agent-core's `RunEvent`: the run's id and the app's `seq` over what the worker sent.
 *
 * @param row - The row.
 * @returns The event.
 */
export function toRunEvent(row: RunEventRow): RunEvent {
  // The worker door checked it is a run event with a `kind` before it was stored.
  const input = row.data as RunEventInput;
  return stamp(input, row.runId, row.seq, row.createdAt.getTime());
}

/**
 * Reads a run, as far as its end and answer go.
 *
 * @param runtime - The runtime.
 * @param runId - The run.
 * @returns It, or undefined.
 */
async function readRun(runtime: TaskRuntime, runId: string): Promise<FollowedRun | undefined> {
  const [run] = await runtime.db
    .select({ id: runs.id, status: runs.status, error: runs.error, usage: runs.usage })
    .from(runs)
    .where(eq(runs.id, runId));
  return run;
}

/**
 * The newest run of a task.
 *
 * @param runtime - The runtime.
 * @param taskId - The task.
 * @returns Its id, or undefined before any run.
 */
export async function latestRunOf(runtime: TaskRuntime, taskId: string): Promise<Pick<Run, 'id'> | undefined> {
  const [run] = await runtime.db
    .select({ id: runs.id })
    .from(runs)
    .where(eq(runs.taskId, taskId))
    .orderBy(desc(runs.startedAt), desc(runs.id))
    .limit(1);
  return run;
}

/**
 * Follows a task's run, telling each of its events once, in order, until it ends, the wait runs out, or the caller
 * leaves. Leaving stops nothing: the task goes on.
 *
 * @param runtime - The runtime.
 * @param options - The task, what to wait for, where to start, and who hears it.
 * @returns How it ended.
 */
export function followTask(runtime: TaskRuntime, options: FollowOptions): Promise<Followed> {
  const { taskId, workspaceId, until, from, skipRunId = null, timeoutMs, signal, onRun, onEvent } = options;
  return new Promise((resolve, reject) => {
    let current: { id: string; sentSeq: number } | undefined;
    let isOver = false;
    let queue: Promise<void> = Promise.resolve();
    const stops: Array<() => void> = [];

    const stopAll = (): void => {
      isOver = true;
      for (const stop of stops) {
        stop();
      }
    };
    const end = (followed: Followed): void => {
      if (!isOver) {
        stopAll();
        resolve(followed);
      }
    };
    /**
     * Runs a step after the ones before it, so events go out in order.
     *
     * @param step - The step.
     */
    const enqueue = (step: () => Promise<void> | void): void => {
      queue = queue
        .then(async () => {
          if (!isOver) {
            await step();
          }
        })
        .catch((error: unknown) => {
          if (!isOver) {
            stopAll();
            reject(error);
          }
        });
    };

    const send = (row: RunEventRow): void => {
      if (current !== undefined) {
        current.sentSeq = row.seq;
      }
      onEvent(toRunEvent(row));
    };
    const adopt = (runId: string, afterSeq: number): void => {
      const isFirst = current === undefined;
      current = { id: runId, sentSeq: afterSeq };
      if (isFirst) {
        onRun?.(runId);
      }
    };
    const drain = async (): Promise<void> => {
      if (current === undefined) {
        return;
      }
      const rows = await runtime.db
        .select()
        .from(runEvents)
        .where(and(eq(runEvents.runId, current.id), gt(runEvents.seq, current.sentSeq)))
        .orderBy(asc(runEvents.seq));
      for (const row of rows) {
        send(row);
      }
    };
    const readTask = async (): Promise<Task | undefined> => {
      const [task] = await runtime.db.select().from(tasks).where(eq(tasks.id, taskId));
      return task;
    };

    /** Catches up from the database: the run to follow, the events not sent yet, and whether it has ended. */
    const sync = async (): Promise<void> => {
      const latest = await latestRunOf(runtime, taskId);
      if (current === undefined) {
        if (from !== undefined) {
          adopt(from.runId, from.afterSeq);
        } else if (latest !== undefined && latest.id !== skipRunId) {
          adopt(latest.id, 0);
        }
      } else if (until === FollowUntil.Task && latest !== undefined && latest.id !== current.id) {
        await drain();
        adopt(latest.id, 0);
      }
      await drain();
      const run = current === undefined ? undefined : await readRun(runtime, current.id);
      const isRunning = run?.status === RunStatus.Running;
      const task = await readTask();
      if (task === undefined) {
        end({ end: FollowEnd.Gone });
        return;
      }
      const isRunOver = run === undefined ? ENDED_UNCLAIMED.has(task.status) : !isRunning;
      const isEnded = until === FollowUntil.Run ? isRunOver : SETTLED.has(task.status) && isRunOver;
      if (isEnded) {
        end({ end: FollowEnd.Ended, task, run });
      }
    };

    stops.push(
      runtime.live.listen(topics.runEventsOf(taskId), (row) =>
        enqueue(async () => {
          const isNext = current !== undefined && row.runId === current.id && row.seq === current.sentSeq + 1;
          const isOld = current !== undefined && row.runId === current.id && row.seq <= current.sentSeq;
          const isOtherRun = current !== undefined && row.runId !== current.id;
          if (isNext) {
            send(row);
          } else if (isOld || (isOtherRun && until === FollowUntil.Run)) {
            return;
          } else {
            await sync();
          }
        }),
      ),
      runtime.live.listen(topics.tasksOf(workspaceId), (task) => {
        if (task.id === taskId) {
          enqueue(sync);
        }
      }),
    );
    if (timeoutMs !== undefined) {
      const timer = setTimeout(() => end({ end: FollowEnd.TimedOut }), timeoutMs);
      stops.push(() => clearTimeout(timer));
    }
    const onAbort = (): void => end({ end: FollowEnd.Left });
    signal.addEventListener('abort', onAbort, { once: true });
    stops.push(() => signal.removeEventListener('abort', onAbort));
    if (signal.aborted) {
      onAbort();
      return;
    }
    enqueue(sync);
  });
}
