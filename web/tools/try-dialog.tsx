import { useMutation } from '@tanstack/react-query';
import { TextareaField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { formWrapperSlot } from '@/components/form-wrapper';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { CodeBlock } from '@/components/ui/code';
import { CopyButton } from '@/components/ui/copy-button';
import { useInvalidate } from '@/lib/invalidate';
import type { SlotNode } from '@/lib/utils';
import type { CapabilityScope } from './capability-scope';
import { mcpKeys } from './query-keys';
import { prettyJson } from './shapes';

/** What a try-it call answered. */
export interface TryAnswer {
  /** The answer, drawn as JSON. */
  answer: unknown;
  /** Whether the call reported its own failure, which is still an answer: a tool's `isError`. */
  reportedFailure?: boolean | undefined;
}

/** What the try dialog is given. */
export interface TryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string | undefined;
  /** What the one field is called: "Arguments", "URI". */
  fieldLabel: string;
  /** A line under it, on what to type. */
  fieldDescription: string;
  /** What it starts with: a template to fill in. */
  defaultValue: string;
  /** How many lines the field is tall. */
  rows: number;
  /**
   * Checks what was typed.
   *
   * @param text - The field's text.
   * @returns What is wrong with it, or undefined.
   */
  validate: (text: string) => string | undefined;
  /**
   * Makes the call.
   *
   * @param text - The field's text, valid.
   * @returns What it answered.
   */
  run: (text: string) => Promise<TryAnswer>;
  /** Whose call it is. Its activity is read again after each call, answered or failed. */
  scope: CapabilityScope;
  /** What the thing takes, drawn under the field: an input schema, a prompt's arguments. */
  referenceSlot?: SlotNode | undefined;
  /** What the submit button says: "Call it", "Read it". */
  submitLabel: string;
}

/**
 * Makes one try-it call (a tool, a resource, a prompt) with what is typed in one field, and shows what it answered.
 * The call runs on mcp-router as any other and is recorded in the activity.
 */
export function TryDialog({
  open,
  onOpenChange,
  title,
  description,
  fieldLabel,
  fieldDescription,
  defaultValue,
  rows,
  validate,
  run,
  scope,
  referenceSlot,
  submitLabel,
}: TryDialogProps) {
  const invalidate = useInvalidate();
  const call = useMutation({
    mutationFn: run,
    onSettled: () => void invalidate(mcpKeys.scopeActivity(scope)),
    meta: { quiet: true },
  });
  const form = useAppForm({
    defaultValues: { input: defaultValue },
    onSubmit: ({ value }) => call.mutateAsync(value.input).catch(() => undefined),
  });
  const answer = call.data === undefined ? null : prettyJson(call.data.answer);

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="lg"
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <>
          <TextareaField
            form={form}
            name="input"
            label={fieldLabel}
            description={fieldDescription}
            rows={rows}
            className="font-mono"
            validators={{ onChange: ({ value }) => validate(value) }}
          />
          {referenceSlot}
          {call.isError ? (
            <Alert variant="destructive" title="The call failed" description={call.error.message} />
          ) : null}
          {call.data?.reportedFailure === true ? (
            <Alert variant="warning" title="It reported a failure" description="The answer says what went wrong." />
          ) : null}
          {answer === null ? null : (
            <CodeBlock
              title="What it answered"
              language="json"
              content={answer}
              wrap
              maxHeight="lg"
              actionSlot={<CopyButton value={answer} label="Copy the answer" />}
            />
          )}
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Close" />
          <form.SubmitButton loadingLabel="Calling…" content={submitLabel} />
        </>
      )}
    />
  );
}
