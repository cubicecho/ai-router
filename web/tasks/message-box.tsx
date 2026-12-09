import { useMutation } from '@tanstack/react-query';
import { SendToTaskDocument } from '@/__generated__/graphql';
import { TextareaField, useAppForm } from '@/components/app-form';
import { FormElement } from '@/components/ui/form-element';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { TASKS_QUERY_KEYS } from './query-keys';
import { isSteering } from './status';

/** What the message box is given. */
export interface MessageBoxProps {
  taskId: string;
  /** The task's status, which decides whether a message steers it or continues it. */
  status: string;
  /** Hears a steer the app took, so the page can draw it until the run says it has it. */
  onSteered: (text: string) => void;
}

/** How many lines the box grows to before it scrolls. */
const MAX_ROWS = 8;

/**
 * The box under a task's conversation. On a running task it steers the run; on any other it continues the task,
 * queueing its next run. Enter sends, Shift+Enter adds a line.
 */
export function MessageBox({ taskId, status, onSteered }: MessageBoxProps) {
  const invalidate = useInvalidate();
  const isSteer = isSteering(status);
  const send = useMutation({
    mutationFn: (text: string) => request(SendToTaskDocument, { taskId, text }),
    onSuccess: async (_data, text) => {
      if (isSteer) {
        onSteered(text);
      }
      await invalidate(TASKS_QUERY_KEYS.one(taskId));
    },
  });
  const form = useAppForm({
    defaultValues: { text: '' },
    onSubmit: async ({ value, formApi }) => {
      const text = value.text.trim();
      if (text === '') {
        return;
      }
      await send.mutateAsync(text);
      formApi.reset();
    },
  });
  return (
    <form.AppForm>
      <FormElement onSubmit={() => form.handleSubmit()} className="flex-row items-end gap-2">
        <TextareaField
          form={form}
          name="text"
          label={isSteer ? 'Steer the run' : 'Reply'}
          labelClassName="sr-only"
          className="min-w-0 flex-1"
          rows={1}
          maxRows={MAX_ROWS}
          placeholder={
            isSteer ? 'Tell the running agent something. Enter sends.' : 'Reply to continue the task. Enter sends.'
          }
          onSubmitEditing={() => form.handleSubmit()}
        />
        <form.SubmitButton variant="info" createLabel={isSteer ? 'Steer' : 'Reply'} loadingLabel="Sending…" />
      </FormElement>
    </form.AppForm>
  );
}
