import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { type PoolFieldsFragment, SetPoolTargetsDocument } from '@/__generated__/llm-router';
import { useAppForm } from '@/components/app-form';
import { Combobox } from '@/components/combobox';
import { DialogLayout } from '@/components/dialog-layout';
import { EmptyState } from '@/components/empty-state';
import { formWrapperSlot } from '@/components/form-wrapper';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Button } from '@/components/ui/button';
import { ChevronDown, ChevronUp, Plus, Trash2 } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { type DraftTarget, draftTargetsOf, nextDraftKey } from './draft-targets';
import { useProviderModels } from './provider-models';
import { POOL_CHANGE_KEYS } from './query-keys';

/** What the targets dialog is given. */
export interface TargetsDialogProps {
  /** Whether the dialog is showing. */
  open: boolean;
  /** Called when the dialog asks to open or close. */
  onOpenChange: (open: boolean) => void;
  /** The pool whose targets are edited. */
  pool: PoolFieldsFragment;
  /** Every provider a target may name. */
  providers: readonly { id: string; name: string }[];
}

/** Edits a pool's targets as one ordered list, saved whole. */
export function TargetsDialog({ open, onOpenChange, pool, providers }: TargetsDialogProps) {
  const invalidate = useInvalidate();
  const [providerId, setProviderId] = useState<string | undefined>(undefined);
  const [model, setModel] = useState('');
  const listing = useProviderModels(open ? providerId : undefined);
  const modelOptions = (listing.data?.providerModels.models ?? []).map((listed) => ({
    value: listed.upstreamId,
    label: listed.upstreamId,
  }));
  const save = useMutation({
    mutationFn: (targets: readonly DraftTarget[]) =>
      request('llm-router', SetPoolTargetsDocument, {
        poolId: pool.id,
        targets: targets.map((target) => ({ providerId: target.providerId, model: target.model })),
      }),
    onSuccess: () => {
      void invalidate(...POOL_CHANGE_KEYS);
      onOpenChange(false);
    },
  });
  const form = useAppForm({
    defaultValues: { targets: draftTargetsOf(pool.targets) },
    onSubmit: ({ value }) => save.mutateAsync(value.targets),
  });
  const chosen = providers.find((provider) => provider.id === providerId);
  const canAdd = chosen !== undefined && model.trim() !== '';
  const close = (next: boolean) => {
    if (!next) {
      form.reset();
    }
    onOpenChange(next);
  };

  return (
    <DialogLayout
      open={open}
      onOpenChange={close}
      title={`${pool.name}'s targets`}
      description="Where a call to this pool may go: a provider and the model's id there. List a target twice to give it twice the calls."
      hasUnsavedChanges={() => !form.state.isDefaultValue}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <form.Field name="targets" mode="array">
          {(field) => {
            const targets = field.state.value;
            const add = () => {
              if (chosen === undefined) {
                return;
              }
              field.pushValue({
                key: nextDraftKey(targets),
                providerId: chosen.id,
                providerName: chosen.name,
                model: model.trim(),
              });
              setModel('');
            };
            return (
              <>
                {targets.length === 0 ? (
                  <EmptyState compact title="No targets yet. Add one below." />
                ) : (
                  <List
                    label="Targets"
                    contentSlot={targets.map((target, index) => {
                      const id = `${target.providerName}/${target.model}`;
                      return (
                        <ListItem
                          key={target.key}
                          title={id}
                          titleClassName="font-mono"
                          actionSlot={
                            <>
                              <Button
                                variant="outline"
                                size="icon-sm"
                                aria-label={`Move ${id} up`}
                                disabled={index === 0}
                                onClick={() => field.moveValue(index, index - 1)}
                                iconSlot={<ChevronUp />}
                              />
                              <Button
                                variant="outline"
                                size="icon-sm"
                                aria-label={`Move ${id} down`}
                                disabled={index === targets.length - 1}
                                onClick={() => field.moveValue(index, index + 1)}
                                iconSlot={<ChevronDown />}
                              />
                              <Button
                                variant="destructive-outline"
                                size="icon-sm"
                                aria-label={`Remove ${id}`}
                                onClick={() => field.removeValue(index)}
                                iconSlot={<Trash2 />}
                              />
                            </>
                          }
                        />
                      );
                    })}
                  />
                )}
                <div className="grid gap-2 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
                  <Combobox
                    aria-label="Provider"
                    placeholder="Provider"
                    options={providers.map((provider) => ({ value: provider.id, label: provider.name }))}
                    value={providerId}
                    onValueChange={(next) => {
                      setProviderId(next);
                      setModel('');
                    }}
                  />
                  <Combobox
                    aria-label="Model at the provider"
                    placeholder="Model at the provider, such as qwen3:8b"
                    searchable
                    freeText
                    disabled={chosen === undefined}
                    options={modelOptions}
                    emptyMessage={listing.isPending ? 'Loading its models…' : 'It lists no models. Type the id.'}
                    value={model === '' ? undefined : model}
                    onValueChange={setModel}
                  />
                  <Button
                    variant="positive-outline"
                    iconSlot={<Plus />}
                    disabled={!canAdd}
                    onClick={add}
                    content="Add"
                  />
                </div>
              </>
            );
          }}
        </form.Field>
      }
      footerActionsSlot={(dismiss) => (
        <>
          <Button variant="outline" onClick={dismiss} content="Cancel" />
          <form.SubmitButton content="Save targets" />
        </>
      )}
    />
  );
}
