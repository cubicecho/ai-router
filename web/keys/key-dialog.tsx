import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { InputField, NumberField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Code, CodeBlock } from '@/components/ui/code';
import { CopyButton } from '@/components/ui/copy-button';
import { FormElement } from '@/components/ui/form-element';
import { KeyRound } from '@/components/ui/icons';

/** What a person states about a new key. */
export interface NewKey {
  name: string;
  /** null for a key that never expires. */
  expiresInDays: number | null;
}

/** What the key dialog is given. */
export interface KeyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the dialog says one key is for. */
  description: string;
  /** What the name field says to enter. */
  nameDescription: string;
  /** Who sends the key, to start "… send it as". */
  sender: string;
  /** Makes the key and answers its secret. */
  createKey: (key: NewKey) => Promise<string>;
}

/** Makes a key, then shows it once. */
export function KeyDialog({ open, onOpenChange, description, nameDescription, sender, createKey }: KeyDialogProps) {
  // The key exists in this answer and nowhere else, so it lives only as long as the dialog.
  const [secret, setSecret] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: createKey,
    onSuccess: setSecret,
  });
  const form = useAppForm({
    defaultValues: { name: '', expiresInDays: null as number | null },
    onSubmit: ({ value }) => create.mutateAsync({ name: value.name.trim(), expiresInDays: value.expiresInDays }),
  });
  const close = (next: boolean) => {
    if (next === false) {
      setSecret(null);
      form.reset();
    }
    onOpenChange(next);
  };

  if (secret !== null) {
    return (
      <DialogLayout
        open={open}
        onOpenChange={close}
        iconSlot={<KeyRound />}
        title="Your new key"
        contentSlot={
          <>
            <Alert
              variant="warning"
              title="Copy it now"
              description="This is the only time the key is shown. The router keeps only a hash of it."
            />
            <CodeBlock content={secret} wrap actionSlot={<CopyButton value={secret} label="Copy key" />} />
            <p className="text-foreground/60 text-sm">
              {sender} send it as <Code>Authorization: Bearer</Code> or <Code>x-api-key</Code>.
            </p>
          </>
        }
        footerActionsSlot={(dismiss) => <Button variant="default" onClick={dismiss} content="Done" />}
      />
    );
  }

  return (
    <DialogLayout
      open={open}
      onOpenChange={close}
      title="New key"
      description={description}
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
            description={nameDescription}
            required
            validators={{ onChange: ({ value }) => (value.trim() === '' ? 'Give the key a name.' : undefined) }}
          />
          <NumberField
            form={form}
            name="expiresInDays"
            label="Expires after (days)"
            description="Leave it empty for a key that never expires."
            integer
            min={1}
          />
        </>
      }
      footerActionsSlot={(dismiss) => (
        <>
          <Button variant="outline" onClick={dismiss} content="Cancel" />
          <form.SubmitButton content="Create key" />
        </>
      )}
    />
  );
}
