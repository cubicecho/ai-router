import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import { ChannelMessageType } from '../../protocol/worker.ts';
import { MS_PER_DAY, MS_PER_MINUTE } from '../consts.ts';
import type { DB } from '../db/client.ts';
import { runEvents } from '../db/tables/run-events.ts';
import { runs } from '../db/tables/runs.ts';
import { tasks } from '../db/tables/tasks.ts';
import { RUN_DEFAULTS, type RunSettings } from '../defaults.ts';
import { publishTask, type TaskRuntime } from '../tasks/runtime.ts';
import { TaskStatus } from '../tasks/vocabulary.ts';
import { lockOpenRun } from './report.ts';
import { RunStatus } from './vocabulary.ts';

// Run upkeep, on timers started at boot: runs past the running time limit are stopped, and the events of runs that
// ended long ago are deleted.

/** Calls `sweep` every `ms` until the returned function is called. */
export type Every = (ms: number, sweep: () => void) => () => void;

/** What starting the upkeep takes, besides the runtime. Tests pass a short clock and their own timers. */
export interface RunUpkeepOptions {
  /** Settings that replace `RUN_DEFAULTS`. */
  settings?: Partial<RunSettings>;
  /** The time now. */
  now?: () => Date;
  /** The timer each sweep repeats on. */
  every?: Every;
}

/** The upkeep's timers, stopped at shutdown. */
export interface RunUpkeep {
  stop(): void;
}

/**
 * Repeats a sweep on an interval that doesn't keep the process alive.
 *
 * @param ms - How often.
 * @param sweep - The sweep.
 * @returns What clears the interval.
 */
const everyInterval: Every = (ms, sweep) => {
  const timer = setInterval(sweep, ms);
  timer.unref();
  return () => clearInterval(timer);
};

/**
 * The error a run stopped by the time limit keeps.
 *
 * @param maxRunningMs - The limit.
 * @returns The error, naming the limit.
 */
export function pastTimeLimit(maxRunningMs: number): string {
  return `it ran past the time limit of ${Math.round(maxRunningMs / MS_PER_MINUTE)} minutes`;
}

/**
 * Fails one run that ran past the time limit, as a stop does it: the run is marked `failed` with the error, its task
 * `failed`, and its worker gets `cancel`. The run stays open until its worker's finish, or its worker going away,
 * ends it; that finish leaves both as they are.
 *
 * @param runtime - The runtime.
 * @param runId - The run.
 * @param error - The error it keeps.
 * @returns True when it was still running and is now failed.
 */
async function failRunPastLimit(runtime: TaskRuntime, runId: string, error: string): Promise<boolean> {
  const stopped = await runtime.db.transaction(async (tx) => {
    const open = await lockOpenRun(tx, runId);
    if (open?.run.status !== RunStatus.Running) {
      return undefined;
    }
    const { run, task } = open;
    await tx.update(runs).set({ status: RunStatus.Failed, error }).where(eq(runs.id, runId));
    if (task.status !== TaskStatus.Running) {
      return { workerId: run.workerId, task: undefined };
    }
    const [updated] = await tx
      .update(tasks)
      .set({ status: TaskStatus.Failed, updatedAt: new Date() })
      .where(eq(tasks.id, task.id))
      .returning();
    return { workerId: run.workerId, task: updated };
  });
  if (stopped === undefined) {
    return false;
  }
  if (stopped.workerId !== null) {
    runtime.workers.send(stopped.workerId, { type: ChannelMessageType.Cancel, runId });
  }
  if (stopped.task !== undefined) {
    publishTask(runtime, stopped.task);
  }
  return true;
}

/**
 * Fails every run that has been `running` longer than the time limit.
 *
 * @param runtime - The runtime.
 * @param now - The time now.
 * @param [overrides] - Settings that replace `RUN_DEFAULTS`.
 * @returns How many runs it failed.
 */
export async function stopRunsPastTimeLimit(
  runtime: TaskRuntime,
  now: Date,
  overrides: Partial<RunSettings> = {},
): Promise<number> {
  const { maxRunningMs } = { ...RUN_DEFAULTS, ...overrides };
  const startedBefore = new Date(now.getTime() - maxRunningMs);
  const overdue = await runtime.db
    .select({ id: runs.id })
    .from(runs)
    .where(and(eq(runs.status, RunStatus.Running), isNull(runs.endedAt), lt(runs.startedAt, startedBefore)));
  const error = pastTimeLimit(maxRunningMs);
  let stopped = 0;
  for (const { id } of overdue) {
    if (await failRunPastLimit(runtime, id, error)) {
      stopped += 1;
    }
  }
  return stopped;
}

/**
 * Deletes the events of runs that ended longer ago than they are kept, a batch at a time. Runs, tasks and messages
 * stay; a pruned run has no timeline.
 *
 * @param db - The database.
 * @param now - The time now.
 * @param [overrides] - Settings that replace `RUN_DEFAULTS`.
 * @returns How many events it deleted.
 */
export async function pruneRunEvents(db: DB, now: Date, overrides: Partial<RunSettings> = {}): Promise<number> {
  const { keepEventsDays, pruneBatchSize } = { ...RUN_DEFAULTS, ...overrides };
  const endedBefore = new Date(now.getTime() - keepEventsDays * MS_PER_DAY);
  let deleted = 0;
  let isMore = true;
  while (isMore) {
    const batch = db
      .select({ runId: runEvents.runId, seq: runEvents.seq })
      .from(runEvents)
      .innerJoin(runs, eq(runs.id, runEvents.runId))
      .where(lt(runs.endedAt, endedBefore))
      .limit(pruneBatchSize);
    const gone = await db
      .delete(runEvents)
      .where(sql`(${runEvents.runId}, ${runEvents.seq}) in (${batch})`)
      .returning({ seq: runEvents.seq });
    deleted += gone.length;
    isMore = gone.length === pruneBatchSize;
  }
  return deleted;
}

/**
 * Starts both sweeps: each runs once now, then on its interval. A sweep still going when its next is due skips that
 * one; a failed sweep is logged and tried again next time.
 *
 * @param runtime - The runtime.
 * @param [options] - Settings, the clock and the timer to change.
 * @returns What stops them, at shutdown.
 */
export function startRunUpkeep(runtime: TaskRuntime, options: RunUpkeepOptions = {}): RunUpkeep {
  const settings = { ...RUN_DEFAULTS, ...options.settings };
  const now = options.now ?? (() => new Date());
  const every = options.every ?? everyInterval;

  /**
   * One sweep that never overlaps itself.
   *
   * @param name - What it is called in the log.
   * @param sweep - What it does; resolves to how many rows it changed.
   * @returns The sweep to repeat.
   */
  const guarded = (name: string, sweep: () => Promise<number>): (() => void) => {
    let isSweeping = false;
    return () => {
      if (isSweeping) {
        return;
      }
      isSweeping = true;
      sweep()
        .then((count) => {
          if (count > 0) {
            console.log(`[runs] ${name}: ${count}`);
          }
        })
        .catch((error: unknown) => console.error(`[runs] ${name} failed: ${String(error)}`))
        .finally(() => {
          isSweeping = false;
        });
    };
  };

  const timeLimit = guarded('stopped past the time limit', () => stopRunsPastTimeLimit(runtime, now(), settings));
  const prune = guarded('pruned run events', () => pruneRunEvents(runtime.db, now(), settings));
  const stops = [every(settings.timeLimitCheckMs, timeLimit), every(settings.pruneEveryMs, prune)];
  timeLimit();
  prune();
  return {
    stop: () => {
      for (const stop of stops) {
        stop();
      }
    },
  };
}
