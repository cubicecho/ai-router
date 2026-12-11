import { Combobox } from '@/components/combobox';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Button } from '@/components/ui/button';
import { bindToForm, type FieldProps, FieldWrapper, splitProps, useFieldContext } from '@/components/ui/form';
import { ChevronDown, ChevronUp, X } from '@/components/ui/icons';
import type { SelectOption } from '@/lib/select-options';

/** One target as the dialog holds it: a provider and its model. */
export interface TargetDraft {
  providerId: string;
  /** The model as the provider names it. */
  model: string;
}

/** A provider's models, as the picker offers them. */
export interface ProviderModelChoice {
  providerId: string;
  providerName: string;
  /** Its models, by its own names. */
  models: readonly string[];
}

/** What the targets' rows are given besides the field's own props. */
interface PoolTargetsControlProps {
  /** Every provider that is on, with its models. */
  choices: readonly ProviderModelChoice[];
  /** Whether the models are still being asked for. */
  isLoading: boolean;
}

/** The field's props: its label and description, and what can be picked. */
export type PoolTargetsFieldProps = FieldProps & PoolTargetsControlProps;

/** What separates a provider's id from its model in a picker value. A model never holds a line break. */
const VALUE_SEPARATOR = '\n';

/**
 * A target as one string, for the picker.
 *
 * @param target - The provider and model.
 * @returns Its value.
 */
function pickValueOf({ providerId, model }: TargetDraft): string {
  return `${providerId}${VALUE_SEPARATOR}${model}`;
}

/**
 * Moves one entry of a list by one place.
 *
 * @param list - The list.
 * @param from - The entry's index.
 * @param to - Where it goes.
 * @returns The list with the two swapped.
 */
function swapped<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [a, b] = [next[from], next[to]];
  if (a === undefined || b === undefined) {
    return next;
  }
  next[from] = b;
  next[to] = a;
  return next;
}

/**
 * The pool's targets, in order, each moved up or down or taken off, and a picker that adds one from a provider's
 * models.
 *
 * @param props - What can be picked, and whether it is still loading.
 * @returns The rows and the picker.
 */
function PoolTargetsControl({ choices, isLoading }: PoolTargetsControlProps) {
  const field = useFieldContext<TargetDraft[]>();
  const targets = field.state.value;
  const namesById = new Map(choices.map(({ providerId, providerName }) => [providerId, providerName]));
  const picked = new Set(targets.map(pickValueOf));
  const options: SelectOption[] = choices.flatMap(({ providerId, providerName, models }) =>
    models
      .filter((model) => !picked.has(pickValueOf({ providerId, model })))
      .map((model) => ({
        value: pickValueOf({ providerId, model }),
        label: model,
        group: providerName,
        keywords: [providerName],
        className: 'font-mono',
      })),
  );
  const add = (value: string) => {
    const at = value.indexOf(VALUE_SEPARATOR);
    field.handleChange([...targets, { providerId: value.slice(0, at), model: value.slice(at + 1) }]);
  };
  return (
    <div className="flex flex-col gap-2">
      {targets.length === 0 ? (
        <EmptyState compact title="No targets yet." />
      ) : (
        <List
          label="Targets"
          contentSlot={targets.map((target, index) => {
            const name = `${namesById.get(target.providerId) ?? 'a provider that is off'}/${target.model}`;
            return (
              <ListItem
                key={pickValueOf(target)}
                title={name}
                titleClassName="font-mono"
                meta={`#${index + 1}`}
                actionSlot={
                  <>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      iconSlot={<ChevronUp />}
                      aria-label={`Move ${name} up`}
                      disabled={index === 0}
                      onClick={() => field.handleChange(swapped(targets, index, index - 1))}
                    />
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      iconSlot={<ChevronDown />}
                      aria-label={`Move ${name} down`}
                      disabled={index === targets.length - 1}
                      onClick={() => field.handleChange(swapped(targets, index, index + 1))}
                    />
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      iconSlot={<X />}
                      aria-label={`Take ${name} off`}
                      onClick={() => field.handleChange(targets.filter((_, other) => other !== index))}
                    />
                  </>
                }
              />
            );
          })}
        />
      )}
      <Combobox
        options={isLoading ? [{ note: 'Asking the providers for their models…' }] : options}
        onValueChange={add}
        value={undefined}
        searchable
        placeholder="Add a target"
        searchPlaceholder="Search the providers' models"
        popoverLabel="Providers' models"
        emptyMessage="No more models. A provider that is off is not listed."
      />
    </div>
  );
}

/**
 * The pool's targets as a field: a row each, in order, and the picker that adds one.
 *
 * @param props - The field's label and description, and what can be picked.
 * @returns The field.
 */
function PoolTargetsFieldView(props: PoolTargetsFieldProps) {
  const [fieldProps, control] = splitProps(props);
  return <FieldWrapper asGroup {...fieldProps} controlSlot={<PoolTargetsControl {...control} />} />;
}

/** A pool's targets, bound to a form field holding them as one ordered list. */
export const PoolTargetsField = bindToForm<PoolTargetsFieldProps, TargetDraft[]>(
  PoolTargetsFieldView,
  'PoolTargetsField',
);
