import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SetWorkspaceWorkersDocument, WorkersDocument, type WorkersQuery } from '@/__generated__/agent-router';
import { ComboboxField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { useToast } from '@/components/ui/toast';
import { request } from '@/lib/gql';
import { ANY_WORKER, isLocalWorker, localFirst, offerDifferentServers, workerNamesOf } from '@/workers/shapes';

/** One worker the dialog offers. */
type WorkerRow = WorkersQuery['workers'][number];

/** What the dialog is given. */
export interface WorkspaceWorkersDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  /** What the workspace is called, for the title and the toast. */
  workspaceName: string;
  /** The workers it is pinned to now, in the order it prefers them. None when it is pinned to none. */
  workerIds: readonly string[];
}

/** What the differing-servers warning is given. */
interface DifferingServersProps {
  /** The workers chosen. */
  chosen: readonly WorkerRow[];
}

/** Says that a run's tools depend on which of the chosen workers it lands on, when they do. */
function DifferingServers({ chosen }: DifferingServersProps) {
  if (offerDifferentServers(chosen) === false) {
    return null;
  }
  return (
    <Alert
      variant="warning"
      title="These workers offer different servers"
      description="A run reaches only the servers of the worker it lands on, so its tools may differ from run to run."
    />
  );
}

/** Pins a workspace's runs to some workers, in the order to prefer them, from its next run. */
export function WorkspaceWorkersDialog({
  open,
  onOpenChange,
  workspaceId,
  workspaceName,
  workerIds,
}: WorkspaceWorkersDialogProps) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const workers = useQuery({
    queryKey: ['agent-router', 'workers'],
    queryFn: () => request('agent-router', WorkersDocument),
    enabled: open,
  });
  const save = useMutation({
    mutationFn: (chosen: string[]) =>
      request('agent-router', SetWorkspaceWorkersDocument, { workspaceId, workerIds: chosen }),
    onSuccess: ({ setWorkspaceWorkers }) => {
      void queryClient.invalidateQueries({ queryKey: ['agent-router', 'workspaces'] });
      void queryClient.invalidateQueries({ queryKey: ['agent-router', 'workers'] });
      close(false);
      const pinned = setWorkspaceWorkers.workers.flatMap((row) => row.worker ?? []);
      toast(
        pinned.length === 0
          ? `${workspaceName} runs on any worker that offers the model, from its next run.`
          : `${workspaceName} runs on ${workerNamesOf(pinned)} from its next run.`,
        'positive',
      );
    },
  });
  const form = useAppForm({
    defaultValues: { workerIds: [...workerIds] },
    onSubmit: ({ value }) => save.mutateAsync(value.workerIds).catch(() => undefined),
  });
  // Reset on close, so the next open starts from where the workspace runs then.
  const close = (next: boolean) => {
    if (next === false) {
      form.reset();
    }
    onOpenChange(next);
  };
  const rows = localFirst(workers.data?.workers ?? []);
  const options = rows.map((worker) => ({
    value: worker.id,
    label: worker.name,
    meta: isLocalWorker(worker) ? 'Built in' : (worker.host ?? undefined),
  }));

  return (
    <DialogLayout
      open={open}
      onOpenChange={close}
      title={`Where ${workspaceName} runs`}
      description="A run goes to one of these workers that offers its agent's model and is on and online, the earlier ones first when they are as busy. A run already going stays where it started."
      loading={workers.isPending}
      hasUnsavedChanges={() => form.state.isDefaultValue === false}
      wrapperSlot={(parts, { className }) => (
        <form.AppForm>
          <FormElement onSubmit={() => form.handleSubmit()} className={className}>
            {parts}
          </FormElement>
        </form.AppForm>
      )}
      contentSlot={
        <>
          <ComboboxField
            form={form}
            name="workerIds"
            label="Runs on"
            description="In the order you choose them. With none, its runs go to any worker that offers the model. Choose local to let them run inside agent-router too."
            placeholder={ANY_WORKER}
            options={options}
            multiple
          />
          <form.Subscribe selector={(state) => state.values.workerIds}>
            {(chosenIds) => <DifferingServers chosen={rows.filter((worker) => chosenIds.includes(worker.id))} />}
          </form.Subscribe>
        </>
      }
      footerActionsSlot={(dismiss) => (
        <>
          <Button variant="outline" onClick={dismiss} content="Cancel" />
          <form.SubmitButton content="Save" />
        </>
      )}
    />
  );
}
