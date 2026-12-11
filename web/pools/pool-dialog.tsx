import { useMutation, useQuery } from '@tanstack/react-query';
import {
  type PoolFieldsFragment,
  PoolsAffinityEnum,
  PoolsStrategyEnum,
  ProviderModelsDocument,
  type ProvidersQuery,
  SavePoolDocument,
  type SavePoolMutationVariables,
} from '@/__generated__/graphql';
import { InputField, NumberField, SelectField, SwitchField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { formWrapperSlot } from '@/components/form-wrapper';
import { Button } from '@/components/ui/button';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { PoolTargetsField, type ProviderModelChoice, type TargetDraft } from '@/pools/pool-targets-field';
import { AFFINITY_OPTIONS, POOL_NAME_HINT, poolNameError, STRATEGY_OPTIONS } from '@/pools/pool-text';
import { POOLS_QUERY_KEYS } from '@/pools/query-keys';
import { PROVIDERS_QUERY_KEYS } from '@/providers/query-keys';
import { WORKSPACES_QUERY_KEYS } from '@/workspaces/query-keys';

/** What the pool dialog is given. */
export interface PoolDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The pool to edit, or null to add one. */
  pool: PoolFieldsFragment | null;
  /** Every provider, for their names. */
  providers: ProvidersQuery['providers'];
}

/** The smallest max load factor the server takes. */
const MIN_LOAD_FACTOR = 1;

/**
 * Reads a strategy back from the select.
 *
 * @param value - The select's value.
 * @returns The strategy; least busy for anything else.
 */
function strategyOf(value: string): PoolsStrategyEnum {
  return Object.values(PoolsStrategyEnum).find((strategy) => strategy === value) ?? PoolsStrategyEnum.LeastBusy;
}

/**
 * Reads an affinity back from the select.
 *
 * @param value - The select's value.
 * @returns The affinity; sticky for anything else.
 */
function affinityOf(value: string): PoolsAffinityEnum {
  return Object.values(PoolsAffinityEnum).find((affinity) => affinity === value) ?? PoolsAffinityEnum.Sticky;
}

/**
 * Adds or edits a pool: its name, how it places requests, whether it is on, and its targets in order, picked from the
 * models of the providers that are on.
 *
 * @param props - Whether it is open, the pool, and the providers.
 * @returns The dialog.
 */
export function PoolDialog({ open, onOpenChange, pool, providers }: PoolDialogProps) {
  const invalidate = useInvalidate();
  const isEdit = pool !== null;
  const modelLists = useQuery({
    queryKey: PROVIDERS_QUERY_KEYS.models,
    queryFn: ({ signal }) => request(ProviderModelsDocument, { refresh: false }, signal),
  });
  const choices: ProviderModelChoice[] = (modelLists.data?.providerModels ?? []).map((list) => ({
    providerId: list.provider.id,
    providerName: providers.find((provider) => provider.id === list.provider.id)?.name ?? list.provider.id,
    models: list.models.map((model) => model.id),
  }));
  const save = useMutation({
    mutationFn: (variables: SavePoolMutationVariables) => request(SavePoolDocument, variables),
    meta: { success: 'Saved' },
    onSuccess: () => {
      void invalidate(POOLS_QUERY_KEYS.all);
      void invalidate(WORKSPACES_QUERY_KEYS.all);
      onOpenChange(false);
    },
  });
  const form = useAppForm({
    defaultValues: {
      name: pool?.name ?? '',
      strategy: pool?.strategy ?? PoolsStrategyEnum.LeastBusy,
      affinity: pool?.affinity ?? PoolsAffinityEnum.Sticky,
      maxLoadFactor: pool?.maxLoadFactor ?? null,
      enabled: pool?.enabled ?? true,
      targets: (pool?.targets ?? []).map(({ providerId, model }): TargetDraft => ({ providerId, model })),
    },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        id: pool?.id ?? null,
        name: value.name.trim(),
        strategy: strategyOf(value.strategy),
        affinity: affinityOf(value.affinity),
        maxLoadFactor: value.maxLoadFactor,
        enabled: value.enabled,
        targets: value.targets,
      }),
  });
  const providerNames = providers.map((provider) => provider.name);

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={isEdit ? `Edit ${pool.name}` : 'New pool'}
      description="One model name on /v1 that spreads its calls over several providers' models."
      hasUnsavedChanges={() => !form.state.isDefaultValue}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <>
          <InputField
            form={form}
            name="name"
            label="Name"
            required
            description={`${POOL_NAME_HINT} Apps send it as the model${isEdit ? ', so a rename breaks the old name' : ''}.`}
            validators={{ onChange: ({ value }) => poolNameError(value, providerNames) }}
          />
          <SelectField form={form} name="strategy" label="Strategy" options={STRATEGY_OPTIONS} />
          <SelectField form={form} name="affinity" label="Affinity" options={AFFINITY_OPTIONS} />
          <form.Subscribe selector={(state) => state.values.affinity}>
            {(affinity) =>
              affinity === PoolsAffinityEnum.Sticky ? (
                <NumberField
                  form={form}
                  name="maxLoadFactor"
                  label="Max load factor"
                  min={MIN_LOAD_FACTOR}
                  step={0.25}
                  placeholder="No bound"
                  description="A sticky call moves to the next target once its own runs over this many times the pool's average in flight. Empty for no bound."
                  validators={{
                    onChange: ({ value }) =>
                      value !== null && value < MIN_LOAD_FACTOR ? `At least ${MIN_LOAD_FACTOR}.` : undefined,
                  }}
                />
              ) : null
            }
          </form.Subscribe>
          <SwitchField form={form} name="enabled" label="On" description="A pool that is off is left out of /v1." />
          <PoolTargetsField
            form={form}
            name="targets"
            label="Targets"
            description="In order: round robin takes them in turn, and least busy takes the first on a tie. A target whose provider is off is skipped."
            choices={choices}
            isLoading={modelLists.isPending}
            validators={{ onChange: ({ value }) => (value.length === 0 ? 'Add at least one target.' : undefined) }}
          />
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton isEdit={isEdit} requireChanges={isEdit} createLabel="Add pool" />
        </>
      )}
    />
  );
}
