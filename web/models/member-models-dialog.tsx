import type { WorkspaceFieldsFragment } from '@/__generated__/llm-router';
import { ComboboxField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { useProviderModels } from './provider-models';
import { membersWith, useSetWorkspaceMembers } from './workspace-members';

/** What the member models dialog is given. */
export interface MemberModelsDialogProps {
  /** Whether the dialog is showing. */
  open: boolean;
  /** Called when the dialog asks to open or close. */
  onOpenChange: (open: boolean) => void;
  /** The workspace the member belongs to. */
  workspace: WorkspaceFieldsFragment;
  /** The member's provider. */
  provider: { id: string; name: string };
}

/**
 * Picks which of a member's models a workspace serves. An empty choice serves every model the provider lists,
 * including ones it adds later.
 */
export function MemberModelsDialog({ open, onOpenChange, workspace, provider }: MemberModelsDialogProps) {
  const listing = useProviderModels(open ? provider.id : undefined);
  const setMembers = useSetWorkspaceMembers(workspace.id);
  const member = workspace.members.find((entry) => entry.providerId === provider.id);
  const stored = (member?.models ?? []).filter((model): model is string => model !== null);
  // A chosen model the provider no longer lists stays choosable, so opening the dialog never drops it quietly.
  const listed = (listing.data?.providerModels.models ?? []).map((model) => model.upstreamId);
  const options = [...new Set([...listed, ...stored])].map((model) => ({ value: model, label: model }));
  const failure = listing.data?.providerModels.skipped[0]?.error;
  const defaultModels: readonly string[] = stored;
  const form = useAppForm({
    defaultValues: { models: defaultModels },
    onSubmit: async ({ value }) => {
      await setMembers.mutateAsync(
        membersWith(workspace, {
          providerId: provider.id,
          enabled: member?.enabled ?? true,
          models: value.models.length > 0 ? value.models : null,
        }),
      );
      onOpenChange(false);
    },
  });

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={`${provider.name}'s models`}
      description={`Which of ${provider.name}'s models ${workspace.name} serves.`}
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
          {failure === undefined ? null : (
            <Alert variant="warning" title={`Could not list ${provider.name}'s models`} description={failure} />
          )}
          <ComboboxField
            form={form}
            name="models"
            label="Models"
            multiple
            freeText
            options={options}
            placeholder="Every model"
            searchPlaceholder="Search models…"
            emptyMessage={listing.isPending ? 'Loading its models…' : 'No models.'}
            description="Leave it empty to serve every model the provider lists, including ones it adds later."
          />
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton requireChanges content="Save models" />
        </>
      )}
    />
  );
}
