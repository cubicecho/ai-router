import { Link } from '@tanstack/react-router';
import type { TaskRowFragment } from '@/__generated__/graphql';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { formatAgo, joinStats } from '@/lib/format';
import { sortTasks } from './status';
import { TaskStatusBadge } from './task-status-badge';

/** What the task list is given. */
export interface TaskListProps {
  /** The workspace's slug, for the links. */
  workspace: string;
  tasks: readonly TaskRowFragment[];
  /** Epoch milliseconds, which the ages count from. */
  now: number;
}

/**
 * Who runs a task, in a few words: its runner, else what its latest run ran on.
 *
 * @param task - The task.
 * @returns Such as "sonnet" or "agent-core · qwen".
 */
export function runnerLabel(task: Pick<TaskRowFragment, 'runner' | 'runs'>): string {
  if (task.runner !== null) {
    return task.runner.name;
  }
  const [latest] = task.runs;
  return latest === undefined ? 'Default runner' : latest.harness;
}

/**
 * A workspace's tasks, running and queued first: each with its status, runner, worker and when it last changed.
 */
export function TaskList({ workspace, tasks, now }: TaskListProps) {
  return (
    <List
      label="Tasks"
      contentSlot={sortTasks(tasks).map((task) => {
        const worker = task.runs[0]?.workerName;
        return (
          <ListItem
            key={task.id}
            title={task.title}
            description={joinStats(runnerLabel(task), worker === undefined ? 'not picked up yet' : `on ${worker}`)}
            meta={
              <span className="flex items-center gap-2">
                <TaskStatusBadge status={task.status} />
                <time dateTime={task.updatedAt} className="text-foreground/60 text-xs tabular-nums">
                  {formatAgo(task.updatedAt, now, { style: 'narrow' })}
                </time>
              </span>
            }
            linkSlot={<Link to="/workspaces/$slug/tasks/$taskId" params={{ slug: workspace, taskId: task.id }} />}
          />
        );
      })}
    />
  );
}
