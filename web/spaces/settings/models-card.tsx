import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { CreateSpaceModelDocument, DeleteSpaceModelDocument } from '@/__generated__/graphql';
import { ComboboxField, SelectField, useAppForm } from '@/components/app-form';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { DialogLayout } from '@/components/dialog-layout';
import { EmptyState } from '@/components/empty-state';
import { formWrapperSlot } from '@/components/form-wrapper';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Button } from '@/components/ui/button';
import { Plus } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { useProviderTest } from '@/providers/use-provider-test';
import { SPACES_QUERY_KEYS } from '@/spaces/query-keys';
import { spaceModelName } from '@/spaces/settings/runner-draft';
import type { SettingsChoices, SettingsSpace } from '@/spaces/settings/types';

/** What the models card is given. */
export interface ModelsCardProps {
  space: SettingsSpace;
  providers: SettingsChoices['providers'];
}

/** What the add-model dialog is given. */
interface AddModelDialogProps {
  space: SettingsSpace;
  providers: SettingsChoices['providers'];
  onOpenChange: (open: boolean) => void;
}

/**
 * Says what the model menu offers while the provider is asked for its list.
 *
 * @param test - The provider's test.
 * @returns A note for the menu, or nothing once there are models.
 */
function modelsNote(test: ReturnType<typeof useProviderTest>): { note: string } | null {
  if (test.isFetching) {
    return { note: 'Asking the provider for its models…' };
  }
  if (test.error !== null) {
    return { note: 'Could not ask the provider. Type the model’s name.' };
  }
  if (test.data !== undefined && !test.data.ok) {
    return { note: `The provider did not answer: ${test.data.error ?? 'no reason given'}. Type the model’s name.` };
  }
  return null;
}

/**
 * Adds one provider model to the space: the provider, then a model from its list or typed.
 *
 * @param props - The space, the providers, and the close.
 * @returns The dialog.
 */
function AddModelDialog({ space, providers, onOpenChange }: AddModelDialogProps) {
  const invalidate = useInvalidate();
  const add = useMutation({
    mutationFn: (values: { providerId: string; model: string }) =>
      request(CreateSpaceModelDocument, { values: { ...values, spaceId: space.id } }),
    onSuccess: () => {
      void invalidate(SPACES_QUERY_KEYS.all);
      onOpenChange(false);
    },
  });
  const onlyProvider = providers.length === 1 ? (providers[0]?.id ?? '') : '';
  // Mirrored from the field, since the model list is asked for whenever the provider changes.
  const [providerId, setProviderId] = useState(onlyProvider);
  const form = useAppForm({
    defaultValues: { providerId: onlyProvider, model: '' },
    onSubmit: ({ value }) => add.mutateAsync({ providerId: value.providerId, model: value.model.trim() }),
  });
  const test = useProviderTest(providerId === '' ? null : providerId, true);
  const taken = new Set(space.models.filter((row) => row.providerId === providerId).map((row) => row.model));
  const note = modelsNote(test);
  const options = [
    ...(note === null ? [] : [note]),
    ...(test.data?.models ?? []).map((model) => ({
      value: model,
      label: model,
      className: 'font-mono',
      disabled: taken.has(model),
      hint: taken.has(model) ? 'The space has it already.' : undefined,
    })),
  ];
  return (
    <DialogLayout
      open
      onOpenChange={onOpenChange}
      title="Add a model"
      description="Apps call it on the space's /v1 as <provider>/<model>, and agent-core runners can run on it."
      hasUnsavedChanges={() => !form.state.isDefaultValue}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <>
          <SelectField
            form={form}
            name="providerId"
            label="Provider"
            required
            placeholder="Pick a provider"
            options={providers.map((provider) => ({ value: provider.id, label: provider.name }))}
            listeners={{
              onChange: ({ value }) => {
                setProviderId(value);
                form.setFieldValue('model', '');
              },
            }}
            validators={{ onChange: ({ value }) => (value === '' ? 'Pick a provider.' : undefined) }}
          />
          <ComboboxField
            form={form}
            name="model"
            label="Model"
            required
            freeText
            searchable
            disabled={providerId === ''}
            placeholder={providerId === '' ? 'Pick a provider first' : 'Pick or type a model'}
            description="From the provider's list, or typed as the provider names it."
            options={options}
            validators={{
              onChange: ({ value }) => {
                const model = (value ?? '').trim();
                if (model === '') {
                  return 'Pick a model.';
                }
                return taken.has(model) ? 'The space has it already.' : undefined;
              },
            }}
          />
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton createLabel="Add model" />
        </>
      )}
    />
  );
}

/**
 * The provider models the space offers, with Add and Remove.
 *
 * @param props - The space and the providers.
 * @returns The card, and the add dialog while it is open.
 */
export function ModelsCard({ space, providers }: ModelsCardProps) {
  const invalidate = useInvalidate();
  const [isAdding, setIsAdding] = useState(false);
  const remove = useMutation({
    mutationFn: (id: string) => request(DeleteSpaceModelDocument, { id }),
    onSuccess: () => void invalidate(SPACES_QUERY_KEYS.all),
  });
  const nameOf = (providerId: string): string =>
    providers.find((provider) => provider.id === providerId)?.name ?? 'a deleted provider';
  const addButton =
    providers.length === 0 ? (
      <Button variant="outline" size="sm" linkSlot={<Link to="/providers" />} content="Add a provider first" />
    ) : (
      <Button variant="info" size="sm" iconSlot={<Plus />} onClick={() => setIsAdding(true)} content="Add model" />
    );
  return (
    <>
      <CardLayout
        level={2}
        title="Models"
        description="The provider models its tasks and apps may use. Any other is refused on its /v1."
        actionSlot={addButton}
        emptySlot={<EmptyState compact title="No models yet. Add one for agent-core runners and apps." />}
        contentSlot={
          space.models.length === 0 ? null : (
            <List
              label="Models"
              contentSlot={space.models.map((row) => {
                const name = spaceModelName(nameOf(row.providerId), row.model);
                return (
                  <ListItem
                    key={row.id}
                    title={name}
                    titleClassName="font-mono"
                    actionSlot={
                      <ConfirmButton
                        size="sm"
                        title={`Remove ${name}?`}
                        description="Apps calling it on this space's /v1 are refused, and agent-core runners on it stop finding it."
                        confirmLabel="Remove"
                        loading={remove.isPending && remove.variables === row.id}
                        onConfirm={() => remove.mutate(row.id)}
                        content="Remove"
                      />
                    }
                  />
                );
              })}
            />
          )
        }
      />
      {isAdding ? <AddModelDialog space={space} providers={providers} onOpenChange={setIsAdding} /> : null}
    </>
  );
}
