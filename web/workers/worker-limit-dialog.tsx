import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SetWorkerMaxConcurrentRunsDocument, type WorkersQuery } from '@/__generated__/graphql';
import { NumberField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { request } from '@/lib/gql';
import { concurrentRunsError, isLocalWorker } from './shapes';

/** What the dialog is given. */
export interface WorkerLimitDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  worker: WorkersQuery['workers'][number];
}

/** Sets how many runs a worker may run at once. */
export function WorkerLimitDialog({ open, onOpenChange, worker }: WorkerLimitDialogProps) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (maxConcurrentRuns: number | null) =>
      request(SetWorkerMaxConcurrentRunsDocument, { id: worker.id, maxConcurrentRuns }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['workers'] });
      onOpenChange(false);
    },
  });
  const defaultValues: { maxConcurrentRuns: number | null } = { maxConcurrentRuns: worker.maxConcurrentRuns };
  const form = useAppForm({
    defaultValues,
    onSubmit: ({ value }) => save.mutateAsync(value.maxConcurrentRuns).catch(() => undefined),
  });

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={`Concurrent runs on ${worker.name}`}
      description="A run past the limit goes to another of its workspace's workers, or is refused. Runs already going carry on."
      hasUnsavedChanges={() => form.state.isDefaultValue === false}
      wrapperSlot={(parts, { className }) => (
        <form.AppForm>
          <FormElement onSubmit={() => form.handleSubmit()} className={className}>
            {parts}
          </FormElement>
        </form.AppForm>
      )}
      contentSlot={
        <NumberField
          form={form}
          name="maxConcurrentRuns"
          label="Max concurrent runs"
          description={
            isLocalWorker(worker)
              ? 'Leave it empty for no limit.'
              : "Leave it empty for the router's default. The worker's own machine may hold it lower."
          }
          integer
          min={1}
          validators={{ onChange: ({ value }) => concurrentRunsError(value) }}
        />
      }
      footerActionsSlot={(dismiss) => (
        <>
          <Button variant="outline" onClick={dismiss} content="Cancel" />
          <form.SubmitButton requireChanges content="Save changes" />
        </>
      )}
    />
  );
}
