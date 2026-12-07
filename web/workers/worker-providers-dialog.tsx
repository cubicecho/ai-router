import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AttachProviderDocument,
  DetachProviderDocument,
  ProvidersDocument,
  type WorkerFieldsFragment,
} from '@/__generated__/agent-router';
import { MODEL_CHOICES_KEY } from '@/agents/query-keys';
import { ComboboxField, useAppForm } from '@/components/app-form';
import { ConfirmButton } from '@/components/confirm-button';
import { DialogLayout } from '@/components/dialog-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { request } from '@/lib/gql';

/** What the dialog is given. */
export interface WorkerProvidersDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  worker: WorkerFieldsFragment;
}

/**
 * The providers a worker on the standard loop may call, by name. Given none, it may call every one agent-router has;
 * the first given narrows it to that one. A worker running its own loop reads none of these.
 */
export function WorkerProvidersDialog({ open, onOpenChange, worker }: WorkerProvidersDialogProps) {
  const queryClient = useQueryClient();
  const providers = useQuery({
    queryKey: ['agent-router', 'providers'],
    queryFn: () => request('agent-router', ProvidersDocument),
    enabled: open,
  });
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['agent-router', 'workers'] });
    void queryClient.invalidateQueries({ queryKey: ['agent-router', 'workspaces'] });
    // The models a worker offers follow its providers, and so does the editor's Model field.
    void queryClient.invalidateQueries({ queryKey: MODEL_CHOICES_KEY });
  };
  const attach = useMutation({
    mutationFn: (name: string) => request('agent-router', AttachProviderDocument, { workerId: worker.id, name }),
    onSuccess: invalidate,
  });
  const detach = useMutation({
    mutationFn: (name: string) => request('agent-router', DetachProviderDocument, { workerId: worker.id, name }),
    onSuccess: invalidate,
  });
  const form = useAppForm({
    defaultValues: { name: '' },
    onSubmit: async ({ value, formApi }) => {
      await attach.mutateAsync(value.name.trim()).catch(() => undefined);
      formApi.reset();
    },
  });
  const given = new Set(worker.providers.map((provider) => provider.name));
  const options = (providers.data?.providers ?? [])
    .filter((provider) => given.has(provider.name) === false)
    .map((provider) => ({
      value: provider.name,
      label: provider.name,
      meta: provider.baseUrl,
      className: 'font-mono',
    }));
  const hasOwnModels = worker.models.some((model) => typeof model === 'string');

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={`${worker.name}'s providers`}
      description="The providers its runs may call. Given none, it may call every provider agent-router has; the first one given narrows it to that one."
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
          {hasOwnModels ? (
            <Alert
              variant="info"
              title="It runs its own loop"
              description="It offers the models it listed when it connected, and calls them itself, so these are not read."
            />
          ) : null}
          {worker.providers.length === 0 ? (
            <EmptyState compact title="None given, so it may call every provider." />
          ) : (
            <List
              label="Providers given"
              contentSlot={worker.providers.map((provider) => (
                <ListItem
                  key={provider.id}
                  title={provider.name}
                  titleClassName="font-mono"
                  actionSlot={
                    <ConfirmButton
                      size="sm"
                      title={`Take ${provider.name} back from ${worker.name}?`}
                      description={
                        worker.providers.length === 1
                          ? 'It is the last one given, so the worker may call every provider again.'
                          : 'Its runs may no longer call that provider. A run already going carries on.'
                      }
                      confirmLabel="Take back"
                      loading={detach.isPending && detach.variables === provider.name}
                      onConfirm={() => detach.mutate(provider.name)}
                      content="Take back"
                    />
                  }
                />
              ))}
            />
          )}
          <ComboboxField
            form={form}
            name="name"
            label="Give it a provider"
            description="A provider's name, or a pool's name from the host. Type one to give a name not listed."
            placeholder="Choose a provider"
            searchable
            freeText
            searchPlaceholder="Find a provider…"
            searchLabel="Find a provider"
            popoverLabel="Providers"
            emptyMessage="Nothing matches."
            options={options}
            validators={{ onChange: ({ value }) => (value.trim() === '' ? 'Name a provider.' : undefined) }}
          />
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Done" />
          <form.SubmitButton content="Give it" />
        </>
      )}
    />
  );
}
