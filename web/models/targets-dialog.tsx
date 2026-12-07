import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { type PoolFieldsFragment, SetPoolTargetsDocument } from '@/__generated__/llm-router';
import { Combobox } from '@/components/combobox';
import { DialogLayout } from '@/components/dialog-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Button } from '@/components/ui/button';
import { ChevronDown, ChevronUp, Plus, Trash2 } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { useInvalidate } from './invalidate';
import { useProviderModels } from './provider-models';
import { POOL_CHANGE_KEYS } from './query-keys';

/** One target as the dialog holds it. */
interface DraftTarget {
  /** Tells two rows apart, since a pool may list one target twice to give it more of the calls. */
  key: number;
  providerId: string;
  providerName: string;
  model: string;
}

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
  const initial = (): DraftTarget[] =>
    pool.targets.map((target, index) => ({
      key: index,
      providerId: target.provider.id,
      providerName: target.provider.name,
      model: target.model,
    }));
  const [targets, setTargets] = useState<DraftTarget[]>(initial);
  const [nextKey, setNextKey] = useState(pool.targets.length);
  const [providerId, setProviderId] = useState<string | undefined>(undefined);
  const [model, setModel] = useState('');
  const listing = useProviderModels(open ? providerId : undefined);
  const modelOptions = (listing.data?.providerModels.models ?? []).map((listed) => ({
    value: listed.upstreamId,
    label: listed.upstreamId,
  }));
  const save = useMutation({
    mutationFn: () =>
      request('llm-router', SetPoolTargetsDocument, {
        poolId: pool.id,
        targets: targets.map((target) => ({ providerId: target.providerId, model: target.model })),
      }),
    onSuccess: () => {
      void invalidate(...POOL_CHANGE_KEYS);
      onOpenChange(false);
    },
  });
  const chosen = providers.find((provider) => provider.id === providerId);
  const canAdd = chosen !== undefined && model.trim() !== '';
  const add = () => {
    if (chosen === undefined) {
      return;
    }
    setTargets([...targets, { key: nextKey, providerId: chosen.id, providerName: chosen.name, model: model.trim() }]);
    setNextKey(nextKey + 1);
    setModel('');
  };
  const move = (from: number, to: number) => {
    const next = [...targets];
    const [moved] = next.splice(from, 1);
    if (moved !== undefined) {
      next.splice(to, 0, moved);
      setTargets(next);
    }
  };
  const close = (next: boolean) => {
    if (next === false) {
      setTargets(initial());
    }
    onOpenChange(next);
  };

  return (
    <DialogLayout
      open={open}
      onOpenChange={close}
      title={`${pool.name}'s targets`}
      description="Where a call to this pool may go: a provider and the model's id there. List a target twice to give it twice the calls."
      contentSlot={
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
                          onClick={() => move(index, index - 1)}
                          iconSlot={<ChevronUp />}
                        />
                        <Button
                          variant="outline"
                          size="icon-sm"
                          aria-label={`Move ${id} down`}
                          disabled={index === targets.length - 1}
                          onClick={() => move(index, index + 1)}
                          iconSlot={<ChevronDown />}
                        />
                        <Button
                          variant="destructive-outline"
                          size="icon-sm"
                          aria-label={`Remove ${id}`}
                          onClick={() => setTargets(targets.filter((_, at) => at !== index))}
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
              disabled={canAdd === false}
              onClick={add}
              content="Add"
            />
          </div>
        </>
      }
      footerActionsSlot={(dismiss) => (
        <>
          <Button variant="outline" onClick={dismiss} content="Cancel" />
          <Button variant="positive" loading={save.isPending} onClick={() => save.mutate()} content="Save targets" />
        </>
      )}
    />
  );
}
