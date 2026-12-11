import { useMutation } from '@tanstack/react-query';
import {
  CreateProviderDocument,
  type ProviderFieldsFragment,
  SetProviderApiKeyDocument,
  SetProviderHeadersDocument,
  UpdateProviderDocument,
} from '@/__generated__/graphql';
import { InputField, PasswordField, SwitchField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { formWrapperSlot } from '@/components/form-wrapper';
import { KeyValueRowsField } from '@/components/key-value-rows-field';
import { Button } from '@/components/ui/button';
import { request } from '@/lib/gql';
import { headersError } from '@/lib/http-headers';
import { httpUrlError } from '@/lib/http-url';
import { useInvalidate } from '@/lib/invalidate';
import type { KeyValueRow } from '@/lib/key-value';
import { type ApiKeyChange, apiKeyChangeOf } from '@/providers/api-key';
import { NAME_HINT, nameError } from '@/providers/names';
import { PROVIDERS_QUERY_KEYS } from '@/providers/query-keys';
import {
  addedTwiceError,
  missingValueError,
  type SecretEntry,
  type StoredSecret,
  secretEntriesFrom,
  storedSecretsError,
  storedSecretsOf,
} from '@/servers/server-draft';
import { StoredSecretsField } from '@/servers/stored-secrets-field';
import { WORKSPACES_QUERY_KEYS } from '@/workspaces/query-keys';

/** What the provider dialog is given. */
export interface ProviderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The provider to edit, or null to add one. */
  provider: ProviderFieldsFragment | null;
}

/** What one save sends. */
interface ProviderSave {
  name: string;
  baseUrl: string;
  apiKey: ApiKeyChange;
  /** The headers, or null when none changed. */
  headers: SecretEntry[] | null;
}

/**
 * Checks the header rows added.
 *
 * @param rows - The rows typed.
 * @param stored - The names stored already.
 * @returns What is wrong with the first bad row, or undefined.
 */
function addedHeadersError(rows: readonly KeyValueRow[], stored: readonly StoredSecret[]): string | undefined {
  return addedTwiceError(rows, stored, 'header') ?? headersError(rows) ?? missingValueError(rows, 'header');
}

/**
 * Saves a provider's row, then its key and its headers when they changed.
 *
 * @param provider - The provider edited, or null for a new one.
 * @param save - The values.
 * @returns Settles once all are written.
 */
async function saveProvider(provider: ProviderFieldsFragment | null, { name, baseUrl, apiKey, headers }: ProviderSave) {
  let id: string;
  if (provider === null) {
    id = (await request(CreateProviderDocument, { values: { name, baseUrl } })).createProvider.id;
  } else {
    const { updateProvider } = await request(UpdateProviderDocument, { id: provider.id, set: { name, baseUrl } });
    if (updateProvider === null) {
      throw new Error('That provider is gone. Someone may have deleted it.');
    }
    id = updateProvider.id;
  }
  if (apiKey.kind !== 'keep') {
    await request(SetProviderApiKeyDocument, { id, apiKey: apiKey.kind === 'set' ? apiKey.apiKey : null });
  }
  if (headers !== null) {
    await request(SetProviderHeadersDocument, { id, headers });
  }
}

/** Adds or edits a provider: its name, its base URL, and its API key and headers, which are written but never shown. */
export function ProviderDialog({ open, onOpenChange, provider }: ProviderDialogProps) {
  const invalidate = useInvalidate();
  const isEdit = provider !== null;
  const hasApiKey = provider?.hasApiKey ?? false;
  const headerNames = provider?.headerNames ?? [];
  const save = useMutation({
    mutationFn: (values: ProviderSave) => saveProvider(provider, values),
    meta: { success: 'Saved' },
    onSuccess: () => {
      void invalidate(PROVIDERS_QUERY_KEYS.all);
      void invalidate(WORKSPACES_QUERY_KEYS.all);
      onOpenChange(false);
    },
  });
  const form = useAppForm({
    defaultValues: {
      name: provider?.name ?? '',
      baseUrl: provider?.baseUrl ?? '',
      apiKey: '',
      clearApiKey: false,
      // What is stored, a row each to keep, replace or remove; then the names added.
      storedHeaders: storedSecretsOf(headerNames),
      headers: [] as KeyValueRow[],
    },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        name: value.name.trim(),
        baseUrl: value.baseUrl.trim(),
        apiKey: apiKeyChangeOf(value.apiKey, value.clearApiKey),
        headers: secretEntriesFrom(value.storedHeaders, value.headers),
      }),
  });

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={isEdit ? `Edit ${provider.name}` : 'New provider'}
      description="An OpenAI-compatible model server: Ollama, vLLM, OpenRouter, OpenAI."
      hasUnsavedChanges={() => !form.state.isDefaultValue}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <>
          <InputField
            form={form}
            name="name"
            label="Name"
            required
            description={`${NAME_HINT} Apps name its models <name>/<model>${isEdit ? ', so a rename breaks the old names' : ''}.`}
            validators={{ onChange: ({ value }) => nameError(value) }}
          />
          <InputField
            form={form}
            name="baseUrl"
            label="Base URL"
            required
            placeholder="http://ollama.lan:11434/v1"
            description="Where its /models and /chat/completions are."
            validators={{ onChange: ({ value }) => httpUrlError(value) }}
          />
          <form.Subscribe selector={(state) => state.values.clearApiKey}>
            {(isClearing) => (
              <PasswordField
                form={form}
                name="apiKey"
                label="API key"
                autoComplete="off"
                disabled={isClearing}
                placeholder={hasApiKey ? 'Set. Type a new key to replace it.' : 'Not set'}
                description="Sealed when saved and never shown again. Leave it empty for a server with no key."
              />
            )}
          </form.Subscribe>
          {hasApiKey ? (
            <SwitchField
              form={form}
              name="clearApiKey"
              label="Remove the key"
              description="Calls go to it with no key."
            />
          ) : null}
          {headerNames.length > 0 ? (
            <StoredSecretsField
              form={form}
              name="storedHeaders"
              label="Stored headers"
              description="Values are sealed and never shown. Replace one to type a new value; the rest stay as they are."
              what="header"
              validators={{ onChange: ({ value }) => storedSecretsError(value, 'header') }}
            />
          ) : null}
          <KeyValueRowsField
            form={form}
            name="headers"
            label={headerNames.length > 0 ? 'More headers' : 'Headers'}
            description="Sent on every call to it, such as OpenRouter's X-Title. Sealed when saved and never shown again. One named Authorization replaces the key."
            keyLabel="Name"
            valueLabel="Value"
            addLabel="Add header"
            removeLabel="Remove header"
            emptyTitle={headerNames.length > 0 ? 'No more headers.' : 'No headers.'}
            masked
            validators={{
              onChangeListenTo: ['storedHeaders'],
              onChange: ({ value, fieldApi }) => addedHeadersError(value, fieldApi.form.getFieldValue('storedHeaders')),
            }}
          />
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton isEdit={isEdit} requireChanges={isEdit} createLabel="Add provider" />
        </>
      )}
    />
  );
}
