import { useMutation } from '@tanstack/react-query';
import { type ProviderFieldsFragment, SetProviderApiKeyDocument } from '@/__generated__/llm-router';
import { PasswordField, useAppForm } from '@/components/app-form';
import { ConfirmButton } from '@/components/confirm-button';
import { DialogLayout } from '@/components/dialog-layout';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { request } from '@/lib/gql';
import { useInvalidate } from './invalidate';
import { llmKeys } from './query-keys';

/** What the key dialog is given. */
export interface ApiKeyDialogProps {
  /** Whether the dialog is showing. */
  open: boolean;
  /** Called when the dialog asks to open or close. */
  onOpenChange: (open: boolean) => void;
  /** The provider whose key is set. */
  provider: ProviderFieldsFragment;
}

/** Sets or clears a provider's key. The key is never shown again: only whether one is set. */
export function ApiKeyDialog({ open, onOpenChange, provider }: ApiKeyDialogProps) {
  const invalidate = useInvalidate();
  const setKey = useMutation({
    mutationFn: (apiKey: string | null) =>
      request('llm-router', SetProviderApiKeyDocument, { id: provider.id, apiKey }),
    onSuccess: () => {
      void invalidate(llmKeys.providers);
      onOpenChange(false);
    },
  });
  const form = useAppForm({
    defaultValues: { apiKey: '' },
    onSubmit: ({ value }) => setKey.mutateAsync(value.apiKey.trim()),
  });

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={`${provider.name}'s key`}
      description="Sent as Authorization: Bearer with every call to it. Once saved it is never shown again."
      hasUnsavedChanges={() => form.state.isDefaultValue === false}
      wrapperSlot={(parts, { className }) => (
        <form.AppForm>
          <FormElement onSubmit={() => form.handleSubmit()} className={className}>
            {parts}
          </FormElement>
        </form.AppForm>
      )}
      contentSlot={
        <PasswordField
          form={form}
          name="apiKey"
          label="API key"
          autoComplete="off"
          required
          validators={{ onChange: ({ value }) => (value.trim() === '' ? 'Paste the key.' : undefined) }}
        />
      }
      footerActionsSlot={(close) => (
        <>
          {provider.apiKeySet ? (
            <ConfirmButton
              title={`Clear ${provider.name}'s key?`}
              description="Its calls go out with no Authorization header, so a server that needs the key refuses them until one is saved again."
              confirmLabel="Clear key"
              loading={setKey.isPending && setKey.variables === null}
              onConfirm={() => setKey.mutate(null)}
              content="Clear key"
            />
          ) : null}
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton content="Save key" />
        </>
      )}
    />
  );
}
