import { useMutation } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { StartTaskDocument } from '@/__generated__/graphql';
import { InputField, SelectField, TextareaField, useAppForm } from '@/components/app-form';
import { CardLayout } from '@/components/card-layout';
import { FieldRow } from '@/components/field-row';
import { FormElement } from '@/components/ui/form-element';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { TASKS_QUERY_KEYS } from './query-keys';

/** A runner of the workspace, as the picker offers it. */
export interface RunnerChoice {
  id: string;
  name: string;
  harness: string;
  model: string;
  isDefault: boolean;
}

/** What the new task box is given. */
export interface NewTaskFormProps {
  /** The workspace's slug. */
  workspace: string;
  /** The workspace's runners; the default is picked to start with. */
  runners: readonly RunnerChoice[];
}

/** How many lines the message box grows to before it scrolls. */
const MESSAGE_MAX_ROWS = 10;
/** How many lines it starts at. */
const MESSAGE_ROWS = 3;

/**
 * The runner a new task starts on: the workspace's default, else its first.
 *
 * @param runners - The workspace's runners.
 * @returns Its id, or an empty string when the workspace has none.
 */
function startingRunner(runners: readonly RunnerChoice[]): string {
  return (runners.find((runner) => runner.isDefault) ?? runners[0])?.id ?? '';
}

/**
 * The New task box at the top of a workspace: a message, an optional title, and the runner to run it on. Starting the
 * task opens its page.
 */
export function NewTaskForm({ workspace, runners }: NewTaskFormProps) {
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const start = useMutation({
    mutationFn: (values: { message: string; title: string; runnerId: string }) =>
      request(StartTaskDocument, {
        workspace,
        message: values.message,
        title: values.title.trim() === '' ? null : values.title.trim(),
        runnerId: values.runnerId === '' ? null : values.runnerId,
      }),
    onSuccess: async ({ startTask }) => {
      await invalidate(TASKS_QUERY_KEYS.ofWorkspaceAll(workspace));
      await navigate({ to: '/workspaces/$slug/tasks/$taskId', params: { slug: workspace, taskId: startTask.id } });
    },
  });
  const form = useAppForm({
    defaultValues: { message: '', title: '', runnerId: startingRunner(runners) },
    onSubmit: async ({ value }) => {
      await start.mutateAsync(value);
    },
  });
  const runnerOptions = runners.map((runner) => ({
    value: runner.id,
    label: runner.isDefault ? `${runner.name} (default)` : runner.name,
  }));
  return (
    <CardLayout
      level={2}
      title="New task"
      wrapperSlot={(parts, { className }) => (
        <form.AppForm>
          <FormElement onSubmit={() => form.handleSubmit()} className={className}>
            {parts}
          </FormElement>
        </form.AppForm>
      )}
      contentSlot={
        <div className="grid gap-4">
          <TextareaField
            form={form}
            name="message"
            label="Message"
            required
            placeholder="What should get done?"
            rows={MESSAGE_ROWS}
            maxRows={MESSAGE_MAX_ROWS}
            description="Enter starts it, Shift+Enter adds a line."
            onSubmitEditing={() => form.handleSubmit()}
            validators={{ onSubmit: ({ value }) => (value.trim() === '' ? 'Say what the task is.' : undefined) }}
          />
          <FieldRow
            contentSlot={
              <>
                <InputField form={form} name="title" label="Title" placeholder="Made from the message if left empty" />
                {runners.length === 0 ? null : (
                  <SelectField form={form} name="runnerId" label="Runner" options={runnerOptions} />
                )}
              </>
            }
          />
        </div>
      }
      footerActionsSlot={<form.SubmitButton createLabel="Start task" loadingLabel="Starting…" />}
    />
  );
}
