import { useMutation } from '@tanstack/react-query';
import type { ServerTrialFieldsFragment } from '@/__generated__/graphql';
import { InputField, NumberField, SelectField, SwitchField, TextareaField, useAppForm } from '@/components/app-form';
import { CardLayout } from '@/components/card-layout';
import { formWrapperSlot } from '@/components/form-wrapper';
import { LoadError } from '@/components/load-state';
import { Alert } from '@/components/ui/alert';
import { CodeBlock } from '@/components/ui/code';
import { useInvalidate } from '@/lib/invalidate';
import { isRecord } from '@/lib/is-record';
import { SERVERS_QUERY_KEYS } from '@/servers/query-keys';
import {
  type ArgumentField,
  ArgumentKind,
  type ArgumentValues,
  fieldError,
  formatJson,
  initialValues,
} from '@/servers/schema-form';

/** What a try's form is given. */
export interface TryFormProps {
  /** What is being tried, as the card's title: the tool's, resource's or prompt's name. */
  title: string;
  description?: string | null | undefined;
  /** The fields to fill before running; none for a resource read as it is. */
  fields: readonly ArgumentField[];
  /** What Run says: "Call", "Read", "Get". */
  runLabel: string;
  /** Sends the try with what was typed. */
  onRun: (values: ArgumentValues) => Promise<ServerTrialFieldsFragment>;
}

/** What one field's validator is handed. */
interface FieldCheck {
  fieldApi: { form: { state: { values: ArgumentValues } } };
}

/**
 * One argument's control, picked by its kind.
 *
 * @param props - The form and the field.
 * @returns The bound control.
 */
function ArgumentControl({ form, field }: { form: ReturnType<typeof useTryForm>; field: ArgumentField }) {
  const label = field.name ?? 'Arguments (JSON object)';
  const common = {
    label,
    required: field.required,
    description: field.description ?? undefined,
    validators: { onChange: ({ fieldApi }: FieldCheck) => fieldError(field, fieldApi.form.state.values) },
  };
  switch (field.kind) {
    case ArgumentKind.Flag:
      return <SwitchField form={form} name={`flags.${field.key}`} {...common} />;
    case ArgumentKind.Number:
    case ArgumentKind.Integer:
      return (
        <NumberField
          form={form}
          name={`numbers.${field.key}`}
          integer={field.kind === ArgumentKind.Integer}
          {...common}
        />
      );
    case ArgumentKind.Choice:
      return (
        <SelectField
          form={form}
          name={`choices.${field.key}`}
          options={field.options.map((option) => ({ value: option, label: option }))}
          clearable={!field.required}
          {...common}
        />
      );
    case ArgumentKind.Json:
      return (
        <TextareaField
          form={form}
          name={`texts.${field.key}`}
          rows={4}
          className="font-mono"
          placeholder={field.name === null ? '{}' : 'JSON'}
          {...common}
          description={field.description ?? 'Typed as JSON.'}
        />
      );
    default:
      return <InputField form={form} name={`texts.${field.key}`} {...common} />;
  }
}

/**
 * The form behind a try: its values start at each field's default.
 *
 * @param fields - The fields.
 * @param onSubmit - Runs the try.
 * @returns The form.
 */
function useTryForm(fields: readonly ArgumentField[], onSubmit: (values: ArgumentValues) => Promise<unknown>) {
  return useAppForm({
    defaultValues: initialValues(fields),
    onSubmit: ({ value }) => onSubmit(value),
  });
}

/**
 * What a try answered: how long it took, then the server's result as JSON, or why it failed.
 *
 * @param props - The try's answer.
 * @returns The answer.
 */
export function TrialResult({ trial }: { trial: ServerTrialFieldsFragment }) {
  const took = `${trial.durationMs} ms`;
  if (trial.error !== null) {
    return (
      <>
        <Alert variant="destructive" title={`It failed after ${took}`} description="What the server said is below." />
        <CodeBlock content={trial.error} wrap maxHeight="md" title="Error" />
      </>
    );
  }
  const isToolError = isRecord(trial.result) && trial.result.isError === true;
  return (
    <>
      {isToolError ? (
        <Alert variant="warning" title="The tool answered with an error" description="Its result is below." />
      ) : null}
      <CodeBlock content={formatJson(trial.result)} maxHeight="lg" title={`Result, in ${took}`} language="json" />
    </>
  );
}

/**
 * One tool, resource or prompt to try: a field per argument, Run, and the answer under it.
 *
 * @param props - What is tried, its fields and how to run it.
 * @returns The card.
 */
export function TryForm({ title, description, fields, runLabel, onRun }: TryFormProps) {
  const invalidate = useInvalidate();
  const run = useMutation({
    mutationFn: onRun,
    // A call counts in the server's runtime, which the Servers page shows.
    onSuccess: () => void invalidate(SERVERS_QUERY_KEYS.all),
    // A failed request is said in the card, not a toast.
    meta: { quiet: true },
  });
  const form = useTryForm(fields, (values) => run.mutateAsync(values).catch(() => undefined));
  return (
    <CardLayout
      level={3}
      title={title}
      titleClassName="font-mono"
      description={description ?? undefined}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <div className="grid gap-4">
          {fields.length === 0 ? <p className="text-foreground/70 text-sm">It takes no arguments.</p> : null}
          {fields.map((field) => (
            <ArgumentControl key={field.key} form={form} field={field} />
          ))}
          {run.error === null ? null : (
            <LoadError error={run.error} what="the try" onRetry={() => form.handleSubmit()} />
          )}
          {run.data === undefined || run.isPending ? null : <TrialResult trial={run.data} />}
        </div>
      }
      footerActionsSlot={<form.SubmitButton createLabel={runLabel} loadingLabel="Running…" />}
    />
  );
}
