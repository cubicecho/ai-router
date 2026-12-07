import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ProviderFieldsFragment, SetProviderDocument } from '@/__generated__/agent-router';
import { MODEL_CHOICES_KEY } from '@/agents/query-keys';
import { CheckboxField, InputField, PasswordField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { request } from '@/lib/gql';
import { NAME_HINT, NAME_PATTERN } from './names';

/** What the provider dialog is given. */
export interface ProviderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The provider to change, or null to add one. */
  provider: ProviderFieldsFragment | null;
}

/** What the form holds. The key is never read back: blank keeps the one set. */
interface ProviderValues {
  name: string;
  baseUrl: string;
  apiKey: string;
  removeKey: boolean;
}

/**
 * Says what `setProvider` should do with the key.
 *
 * @param values - The form.
 * @returns The key to store, `''` to remove the one set, or null to keep it as it is.
 */
function apiKeyOf(values: ProviderValues): string | null {
  if (values.removeKey) {
    return '';
  }
  const key = values.apiKey.trim();
  return key === '' ? null : key;
}

/**
 * Adds one of agent-router's providers, or changes its address or key. A provider's name is how agents name its
 * models, so it never changes here: a provider by another name is another provider.
 */
export function ProviderDialog({ open, onOpenChange, provider }: ProviderDialogProps) {
  const queryClient = useQueryClient();
  const isEdit = provider !== null;
  const save = useMutation({
    mutationFn: (values: ProviderValues) =>
      request('agent-router', SetProviderDocument, {
        name: values.name.trim(),
        baseUrl: values.baseUrl.trim(),
        apiKey: apiKeyOf(values),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['agent-router', 'providers'] });
      // The models a worker offers come from the providers, and so does the editor's Model field.
      void queryClient.invalidateQueries({ queryKey: MODEL_CHOICES_KEY });
      close(false);
    },
  });
  const form = useAppForm({
    defaultValues: {
      name: provider?.name ?? '',
      baseUrl: provider?.baseUrl ?? '',
      apiKey: '',
      removeKey: false,
    } satisfies ProviderValues,
    onSubmit: ({ value }) => save.mutateAsync(value).catch(() => undefined),
  });
  // Reset on close, so the next open starts from the provider as it is then, with no key typed.
  const close = (next: boolean) => {
    if (next === false) {
      form.reset();
    }
    onOpenChange(next);
  };

  return (
    <DialogLayout
      open={open}
      onOpenChange={close}
      title={isEdit ? `Change ${provider.name}` : 'New provider'}
      description="A model server agents call: anything that speaks OpenAI's API. Agents call it from their next request."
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
                ? 'Agents name its models as <name>/<model>, so it never changes.'
                : `${NAME_HINT} Agents name its models as <name>/<model>.`
            }
            disabled={isEdit}
            required
            validators={{
              onChange: ({ value }) => (NAME_PATTERN.test(value.trim()) ? undefined : NAME_HINT),
            }}
          />
          <InputField
            form={form}
            name="baseUrl"
            label="Base URL"
            description="Its OpenAI-compatible address, such as http://ollama.lan:11434/v1."
            required
            validators={{
              onChange: ({ value }) => (URL.canParse(value.trim()) ? undefined : 'Enter an http or https URL.'),
            }}
          />
          <PasswordField
            form={form}
            name="apiKey"
            label="API key"
            autoComplete="off"
            description={
              provider?.apiKeySet === true
                ? 'A key is set. Leave this blank to keep it, or type a new one to replace it. It is never shown.'
                : 'Optional. Sent to this provider alone. Storing one needs AGENT_ROUTER_SECRET_KEY on agent-router.'
            }
          />
          {provider?.apiKeySet === true ? (
            <CheckboxField
              form={form}
              name="removeKey"
              label="Remove its key"
              description="Agents call it with no key from their next request."
            />
          ) : null}
        </>
      }
      footerActionsSlot={(dismiss) => (
        <>
          <Button variant="outline" onClick={dismiss} content="Cancel" />
          <form.SubmitButton requireChanges={isEdit} content={isEdit ? 'Save changes' : 'Add provider'} />
        </>
      )}
    />
  );
}
