import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { TaskChangedDocument, WorkspaceTasksDocument, type WorkspaceTasksQuery } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { Button } from '@/components/ui/button';
import { Settings } from '@/components/ui/icons';
import { SwitchField } from '@/components/ui/switch-field';
import { TASK_PAGE_DEFAULTS } from '@/defaults';
import { request } from '@/lib/gql';
import { useNow } from '@/lib/use-now';
import { useSubscription } from '@/lib/use-subscription';
import { NewTaskForm } from '@/tasks/new-task-form';
import { TASKS_QUERY_KEYS } from '@/tasks/query-keys';
import { HIDDEN_WHEN_DONE, upsertTask } from '@/tasks/status';
import { TaskList } from '@/tasks/task-list';

/** The id the Hide done switch is named by. */
const HIDE_DONE_ID = 'hide-done-tasks';

/**
 * Reads a workspace's tasks.
 *
 * @param slug - The workspace.
 * @param isHidingDone - Whether to leave done and cancelled tasks out.
 * @returns The workspace with its runners and tasks.
 */
function readWorkspaceTasks(slug: string, isHidingDone: boolean): Promise<WorkspaceTasksQuery> {
  return request(WorkspaceTasksDocument, {
    slug,
    where: isHidingDone ? { status: { notInArray: [...HIDDEN_WHEN_DONE] } } : {},
    limit: TASK_PAGE_DEFAULTS.listLimit,
  });
}

/** One workspace: a New task box, and its tasks, live. */
export function WorkspaceRoute() {
  const { slug } = useParams({ from: '/app/workspaces/$slug' });
  const [isHidingDone, setHidingDone] = useState(true);
  const queryClient = useQueryClient();
  const key = TASKS_QUERY_KEYS.ofWorkspace(slug, isHidingDone);
  const tasks = useQuery({ queryKey: key, queryFn: () => readWorkspaceTasks(slug, isHidingDone) });
  useSubscription(
    TaskChangedDocument,
    { workspace: slug },
    {
      onNext: ({ taskChanged }) => {
        queryClient.setQueryData<WorkspaceTasksQuery>(key, (held) =>
          held?.workspace == null
            ? held
            : { workspace: { ...held.workspace, tasks: upsertTask(held.workspace.tasks, taskChanged, isHidingDone) } },
        );
      },
      // What changed while the stream was not open is read again.
      onOpen: () => void queryClient.invalidateQueries({ queryKey: key }),
    },
  );
  const workspace = tasks.data?.workspace ?? null;
  const rows = workspace?.tasks ?? [];
  const now = useNow(rows.length > 0);
  return (
    <PageLayout
      width="page"
      title={workspace?.name ?? slug}
      description={`Its tasks, live. Apps reach it at /s/${slug}/v1 and /s/${slug}/mcp.`}
      loading={tasks.isPending}
      actionSlot={
        <Button
          variant="outline"
          size="sm"
          iconSlot={<Settings />}
          content="Settings"
          linkSlot={<Link to="/workspaces/$slug/settings" params={{ slug }} />}
        />
      }
      contentSlot={
        <>
          <LoadState
            query={tasks}
            what="the workspace"
            record={workspace}
            notFoundLabel={`There is no workspace "${slug}".`}
          />
          {workspace === null ? null : (
            <>
              <NewTaskForm key={workspace.id} workspace={slug} runners={workspace.runners} />
              <CardLayout
                level={2}
                title="Tasks"
                actionSlot={
                  <SwitchField
                    id={HIDE_DONE_ID}
                    label="Hide done"
                    checked={isHidingDone}
                    onCheckedChange={setHidingDone}
                  />
                }
                contentSlot={rows.length === 0 ? null : <TaskList workspace={slug} tasks={rows} now={now} />}
                emptySlot={
                  <EmptyState
                    compact
                    title={
                      isHidingDone
                        ? 'Nothing open. Start a task above, or turn off Hide done to see finished ones.'
                        : 'No tasks yet. Start one above.'
                    }
                  />
                }
              />
            </>
          )}
        </>
      }
    />
  );
}
