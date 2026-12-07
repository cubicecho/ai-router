import { useMutation } from '@tanstack/react-query';
import {
  CreateProviderDocument,
  type ProviderFieldsFragment,
  UpdateProviderDocument,
} from '@/__generated__/llm-router';
import { InputField, SwitchField, TextareaField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { formWrapperSlot } from '@/components/form-wrapper';
import { KeyValueRowsField } from '@/components/key-value-rows-field';
import { Button } from '@/components/ui/button';
import { request } from '@/lib/gql';
import { headersError } from '@/lib/http-headers';
import { httpUrlError } from '@/lib/http-url';
import { useInvalidate } from '@/lib/invalidate';
import { stringRecordOf } from '@/lib/json';
import { recordToRows } from '@/lib/key-value';
import { NAME_HINT, NAME_PATTERN } from './names';
import { headersOf } from './provider-headers';
import { PROVIDER_CHANGE_KEYS } from './query-keys';

/** What the provider dialog is given. */
export interface ProviderDialogProps {
  /** Whether the dialog is showing. */
  open: boolean;
  /** Called when the dialog asks to open or close. */
  onOpenChange: (open: boolean) => void;
  /** The provider to edit, or null to add one. */
  provider: ProviderFieldsFragment | null;
  /** Called with the provider once it is saved. */
  onSaved?: (provider: ProviderFieldsFragment) => void;
}

/** Adds or edits a provider: its name, address, headers and whether it takes calls. */
export function ProviderDialog({ open, onOpenChange, provider, onSaved }: ProviderDialogProps) {
  const invalidate = useInvalidate();
  const isEdit = provider !== null;
  const save = useMutation({
    mutationFn: async (values: {
      name: string;
      displayName: string | null;
      baseUrl: string;
      description: string;
      enabled: boolean;
      headers: Record<string, string>;
    }) => {
      if (provider === null) {
        return (await request('llm-router', CreateProviderDocument, { values })).createProvider;
      }
      const { updateProvider } = await request('llm-router', UpdateProviderDocument, { id: provider.id, set: values });
      if (updateProvider === null) {
        throw new Error('That provider is gone. Someone may have deleted it.');
      }
      return updateProvider;
    },
    onSuccess: (saved) => {
      void invalidate(...PROVIDER_CHANGE_KEYS);
      onOpenChange(false);
      onSaved?.(saved);
    },
  });
  const form = useAppForm({
    defaultValues: {
      name: provider?.name ?? '',
      displayName: provider?.displayName ?? '',
      baseUrl: provider?.baseUrl ?? '',
      description: provider?.description ?? '',
      enabled: provider?.enabled ?? true,
      headers: recordToRows(provider === null ? {} : stringRecordOf(provider.headers)),
    },
    onSubmit: ({ value }) => {
      return save.mutateAsync({
        name: value.name.trim(),
        displayName: value.displayName.trim() === '' ? null : value.displayName.trim(),
        baseUrl: value.baseUrl.trim(),
        description: value.description,
        enabled: value.enabled,
        headers: headersOf(value.headers),
      });
    },
  });

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? `Edit ${provider.name}` : 'New provider'}
      description="A model server llm-router forwards to: anything that speaks OpenAI's API."
      hasUnsavedChanges={() => !form.state.isDefaultValue}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <>
          <InputField
            form={form}
            name="name"
            label="Name"
            description={
              isEdit
                ? `${NAME_HINT} Clients name its models as <name>/<model>, so renaming breaks those that use the old name.`
                : `${NAME_HINT} Clients name its models as <name>/<model>.`
            }
            required
            validators={{
              onChange: ({ value }) => (NAME_PATTERN.test(value.trim()) ? undefined : NAME_HINT),
            }}
          />
          <InputField form={form} name="displayName" label="Display name" />
          <InputField
            form={form}
            name="baseUrl"
            label="Base URL"
            description="Its OpenAI address, such as http://ollama:11434/v1."
            required
            validators={{
              onChange: ({ value }) => httpUrlError(value),
            }}
          />
          <KeyValueRowsField
            form={form}
            name="headers"
            label="Extra headers"
            description="Sent with every call to it. They are shown here, so put a key in the API key instead."
            keyLabel="Name"
            valueLabel="Value"
            addLabel="Add header"
            removeLabel="Remove header"
            emptyTitle="No extra headers."
            validators={{ onChange: ({ value }) => headersError(value) }}
          />
          <TextareaField form={form} name="description" label="Description" rows={2} />
          <SwitchField
            form={form}
            name="enabled"
            label="Takes calls"
            description="Off, it serves no models anywhere, and pools pass it over."
          />
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton requireChanges={isEdit} content={isEdit ? 'Save changes' : 'Add provider'} />
        </>
      )}
    />
  );
}
