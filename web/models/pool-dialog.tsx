import { useMutation } from '@tanstack/react-query';
import {
  CreatePoolDocument,
  type PoolFieldsFragment,
  PoolsAffinityEnum,
  PoolsStrategyEnum,
  UpdatePoolDocument,
} from '@/__generated__/llm-router';
import { InputField, NumberField, SelectField, SwitchField, TextareaField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { request } from '@/lib/gql';
import { useInvalidate } from './invalidate';
import { NAME_HINT, NAME_PATTERN } from './names';
import { AFFINITIES, STRATEGIES } from './pool-text';
import { POOL_CHANGE_KEYS } from './query-keys';

/**
 * Finds a choice by its value.
 *
 * @typeParam T - The choice's value.
 * @param choices - The choices.
 * @param value - The value picked.
 * @returns The value, when it is one of the choices; otherwise the first.
 * @throws {Error} When there are no choices at all.
 */
function choiceOf<T extends string>(choices: readonly { value: T }[], value: string): T {
  const found = choices.find((choice) => choice.value === value);
  const [first] = choices;
  if (found !== undefined) {
    return found.value;
  }
  if (first === undefined) {
    throw new Error('There are no choices to pick from.');
  }
  return first.value;
}

/** What a saved pool's fields are. */
interface PoolValues {
  name: string;
  displayName: string | null;
  description: string;
  enabled: boolean;
  strategy: PoolsStrategyEnum;
  affinity: PoolsAffinityEnum;
  maxLoadFactor: number | null;
}

/** What the pool dialog is given. */
export interface PoolDialogProps {
  /** Whether the dialog is showing. */
  open: boolean;
  /** Called when the dialog asks to open or close. */
  onOpenChange: (open: boolean) => void;
  /** The pool to edit, or null to make one. */
  pool: PoolFieldsFragment | null;
  /** Called with the pool once it is saved. */
  onSaved?: (pool: PoolFieldsFragment) => void;
}

/** Makes or edits a pool: its name and how it picks a target. Its targets are edited on their own. */
export function PoolDialog({ open, onOpenChange, pool, onSaved }: PoolDialogProps) {
  const invalidate = useInvalidate();
  const isEdit = pool !== null;
  const save = useMutation({
    mutationFn: async (values: PoolValues) => {
      if (pool === null) {
        return (await request('llm-router', CreatePoolDocument, { values })).createPool;
      }
      const { updatePool } = await request('llm-router', UpdatePoolDocument, { id: pool.id, set: values });
      if (updatePool === null) {
        throw new Error('That pool is gone. Someone may have deleted it.');
      }
      return updatePool;
    },
    onSuccess: (saved) => {
      void invalidate(...POOL_CHANGE_KEYS);
      onOpenChange(false);
      onSaved?.(saved);
    },
  });
  const form = useAppForm({
    defaultValues: {
      name: pool?.name ?? '',
      displayName: pool?.displayName ?? '',
      description: pool?.description ?? '',
      enabled: pool?.enabled ?? true,
      strategy: pool?.strategy ?? PoolsStrategyEnum.LeastBusy,
      affinity: pool?.affinity ?? PoolsAffinityEnum.Sticky,
      maxLoadFactor: pool?.maxLoadFactor ?? (null as number | null),
    },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        name: value.name.trim(),
        displayName: value.displayName.trim() === '' ? null : value.displayName.trim(),
        description: value.description,
        enabled: value.enabled,
        strategy: choiceOf(STRATEGIES, value.strategy),
        affinity: choiceOf(AFFINITIES, value.affinity),
        maxLoadFactor: value.maxLoadFactor,
      }),
  });

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? `Edit ${pool.name}` : 'New pool'}
      description="One model name served by several targets, the router picking one for each call."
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
          <InputField
            form={form}
            name="name"
            label="Name"
            description={
              isEdit
                ? `${NAME_HINT} Clients ask for the pool by it, so renaming breaks those that use the old name.`
                : `${NAME_HINT} Clients ask for the pool by it, as their model.`
            }
            required
            validators={{ onChange: ({ value }) => (NAME_PATTERN.test(value.trim()) ? undefined : NAME_HINT) }}
          />
          <InputField form={form} name="displayName" label="Display name" />
          <SelectField form={form} name="strategy" label="Picks a target" options={STRATEGIES} />
          <SelectField form={form} name="affinity" label="Conversations" options={AFFINITIES} />
          <NumberField
            form={form}
            name="maxLoadFactor"
            label="Load factor"
            description="A kept conversation moves on once its target holds more than this times the average. Empty is off; 1.25 is a good start."
            min={1}
            step={0.05}
          />
          <TextareaField form={form} name="description" label="Description" rows={2} />
          <SwitchField form={form} name="enabled" label="Takes calls" description="Off, calls naming it are refused." />
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton requireChanges={isEdit} content={isEdit ? 'Save changes' : 'Create pool'} />
        </>
      )}
    />
  );
}
