import { canAttach } from '@/terminal/attach-client';

/** The run Attach is open on, and its task, so a later run of the task can be followed. */
export interface AttachedRun {
  runId: string;
  /** Null when the run's task was not read. */
  taskId: string | null;
}

/** A running run, as far as following a takeover reads it. */
export interface FollowableRun {
  id: string;
  harness: string;
  terminalOpen: boolean;
  task?: { id: string } | null | undefined;
}

/**
 * Finds the run that took the attached terminal over: a later running `claude` run of the same task, with its
 * terminal open.
 *
 * @param attached - The run Attach is open on.
 * @param runs - The running runs, as the page last read them.
 * @returns That run's id, or undefined while none has.
 */
export function takeoverOf(attached: AttachedRun, runs: readonly FollowableRun[]): string | undefined {
  const { runId, taskId } = attached;
  if (taskId === null) {
    return undefined;
  }
  return runs.find((run) => run.id !== runId && run.task?.id === taskId && canAttach(run))?.id;
}
