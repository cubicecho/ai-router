import { TasksStatusEnum } from '@/__generated__/graphql';

// What a task's status means on the pages: where it sorts, whether "Hide done" hides it, and what can be done to it.

/** A task's status, as the schema spells it. */
export type TaskStatus = (typeof TasksStatusEnum)[keyof typeof TasksStatusEnum];

/** The statuses "Hide done" hides: the task is over, and nothing is wrong with it. */
export const HIDDEN_WHEN_DONE: readonly TaskStatus[] = [TasksStatusEnum.Done, TasksStatusEnum.Cancelled];

/** The order the list groups statuses in: what is moving, then what waits on a person, then what is over. */
const STATUS_RANK: Readonly<Record<TaskStatus, number>> = {
  [TasksStatusEnum.Running]: 0,
  [TasksStatusEnum.Queued]: 0,
  [TasksStatusEnum.NeedsYou]: 1,
  [TasksStatusEnum.Idle]: 1,
  [TasksStatusEnum.Failed]: 2,
  [TasksStatusEnum.Done]: 2,
  [TasksStatusEnum.Cancelled]: 2,
};

/** Where a status the bundle does not know sorts: last. */
const UNKNOWN_RANK = 3;

/** What can be done to a task from its page. */
export const TaskAction = {
  /** Cancel a queued or running task. */
  Stop: 'stop',
  /** Close it: it is done. */
  Done: 'done',
  /** Queue a failed or cancelled task again. */
  Retry: 'retry',
} as const;
export type TaskAction = (typeof TaskAction)[keyof typeof TaskAction];

/**
 * The actions a task's header offers in its status.
 *
 * @param status - The task's status.
 * @returns Stop while it is queued or running, Done while it waits on a reply, Retry once it failed or was cancelled.
 */
export function actionsFor(status: string): TaskAction[] {
  switch (status) {
    case TasksStatusEnum.Queued:
    case TasksStatusEnum.Running:
      return [TaskAction.Stop];
    case TasksStatusEnum.Idle:
    case TasksStatusEnum.NeedsYou:
      return [TaskAction.Done];
    case TasksStatusEnum.Failed:
    case TasksStatusEnum.Cancelled:
      return [TaskAction.Retry];
    default:
      return [];
  }
}

/**
 * Whether a message to the task steers the run in progress, rather than queueing the next one.
 *
 * @param status - The task's status.
 * @returns true while it is running.
 */
export function isSteering(status: string): boolean {
  return status === TasksStatusEnum.Running;
}

/**
 * Whether "Hide done" hides a task.
 *
 * @param status - The task's status.
 * @returns true when it is done or cancelled.
 */
export function isHiddenWhenDone(status: string): boolean {
  return (HIDDEN_WHEN_DONE as readonly string[]).includes(status);
}

/** What the list orders a task by. */
export interface SortableTask {
  status: string;
  /** When it last changed, as an ISO timestamp. */
  updatedAt: string;
}

/**
 * Orders tasks as the workspace page lists them: running and queued first, then those waiting on a person, then the
 * ones that are over; the most recently changed first within each.
 *
 * @typeParam T - The task's shape.
 * @param tasks - The tasks, in any order.
 * @returns A new array, in list order.
 */
export function sortTasks<T extends SortableTask>(tasks: readonly T[]): T[] {
  const rank = (status: string): number => STATUS_RANK[status as TaskStatus] ?? UNKNOWN_RANK;
  return [...tasks].sort(
    (a, b) => rank(a.status) - rank(b.status) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  );
}

/**
 * Puts a task as it is now into a list: in place of its old self, or added.
 *
 * @typeParam T - The task's shape.
 * @param tasks - The list.
 * @param task - The task, as `taskChanged` told it.
 * @param isHidingDone - Whether "Hide done" is on, which takes a task that is now done out.
 * @returns A new list.
 */
export function upsertTask<T extends { id: string; status: string }>(
  tasks: readonly T[],
  task: T,
  isHidingDone: boolean,
): T[] {
  const others = tasks.filter((held) => held.id !== task.id);
  return isHidingDone && isHiddenWhenDone(task.status) ? others : [task, ...others];
}
