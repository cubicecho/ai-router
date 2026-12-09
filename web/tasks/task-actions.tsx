import { useMutation } from '@tanstack/react-query';
import { CloseTaskDocument, RetryTaskDocument, StopTaskDocument } from '@/__generated__/graphql';
import { ConfirmButton } from '@/components/confirm-button';
import { Button } from '@/components/ui/button';
import { Check, Square, Undo2 } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { TASKS_QUERY_KEYS } from './query-keys';
import { actionsFor, TaskAction } from './status';

/** What the task's buttons are given. */
export interface TaskActionsProps {
  workspace: string;
  taskId: string;
  status: string;
}

/** The task's own buttons, as its status allows: Stop while it is queued or running, Done, or Retry. */
export function TaskActions({ workspace, taskId, status }: TaskActionsProps) {
  const invalidate = useInvalidate();
  const settle = () => invalidate(TASKS_QUERY_KEYS.one(taskId), TASKS_QUERY_KEYS.ofWorkspaceAll(workspace));
  const stop = useMutation({ mutationFn: () => request(StopTaskDocument, { taskId }), onSuccess: settle });
  const close = useMutation({ mutationFn: () => request(CloseTaskDocument, { taskId }), onSuccess: settle });
  const retry = useMutation({ mutationFn: () => request(RetryTaskDocument, { taskId }), onSuccess: settle });
  return (
    <span className="flex flex-wrap items-center gap-2">
      {actionsFor(status).map((action) => {
        switch (action) {
          case TaskAction.Stop:
            return (
              <ConfirmButton
                key={action}
                size="sm"
                iconSlot={<Square />}
                content="Stop"
                loading={stop.isPending}
                title="Stop this task?"
                description="Its run is cancelled where it is, and the task ends cancelled. Retry queues it again."
                confirmLabel="Stop"
                onConfirm={() => stop.mutate()}
              />
            );
          case TaskAction.Done:
            return (
              <Button
                key={action}
                size="sm"
                variant="positive-outline"
                iconSlot={<Check />}
                content="Done"
                hint="Close the task. A new message reopens it."
                loading={close.isPending}
                onClick={() => close.mutate()}
              />
            );
          case TaskAction.Retry:
            return (
              <Button
                key={action}
                size="sm"
                variant="outline"
                iconSlot={<Undo2 />}
                content="Retry"
                loading={retry.isPending}
                onClick={() => retry.mutate()}
              />
            );
          default:
            return null;
        }
      })}
    </span>
  );
}
