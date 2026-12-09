import { useMutation } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { CreateWorkspaceDocument } from '@/__generated__/graphql';
import { InputField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { formWrapperSlot } from '@/components/form-wrapper';
import { Button } from '@/components/ui/button';
import { Plus } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { WORKSPACES_QUERY_KEYS } from '@/workspaces/query-keys';
import { slugError, slugFromName } from '@/workspaces/settings/slug';

/** What the new-workspace dialog is given. */
export interface NewWorkspaceDialogProps {
  onOpenChange: (open: boolean) => void;
}

/**
 * Makes a workspace from a name and a slug, then opens its settings.
 *
 * @param props - The close.
 * @returns The dialog.
 */
export function NewWorkspaceDialog({ onOpenChange }: NewWorkspaceDialogProps) {
  const invalidate = useInvalidate();
  const navigate = useNavigate();
  const create = useMutation({
    mutationFn: (values: { name: string; slug: string }) => request(CreateWorkspaceDocument, { values }),
    meta: { success: 'Created' },
    onSuccess: async ({ createWorkspace }) => {
      await invalidate(WORKSPACES_QUERY_KEYS.all);
      onOpenChange(false);
      await navigate({ to: '/workspaces/$slug', params: { slug: createWorkspace.slug } });
    },
  });
  const form = useAppForm({
    defaultValues: { name: '', slug: '' },
    onSubmit: ({ value }) => create.mutateAsync({ name: value.name.trim(), slug: value.slug.trim() }),
  });
  return (
    <DialogLayout
      open
      onOpenChange={onOpenChange}
      title="New workspace"
      description="Its own agents: the models it runs on, with the tools of the MCP servers it uses."
      hasUnsavedChanges={() => !form.state.isDefaultValue}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <>
          <InputField
            form={form}
            name="name"
            label="Name"
            required
            validators={{ onChange: ({ value }) => (value.trim() === '' ? 'Name the workspace.' : undefined) }}
            listeners={{
              onChange: ({ value }) => {
                // Follows the name until the slug is typed in itself.
                if (form.state.fieldMeta.slug?.isTouched !== true) {
                  form.setFieldValue('slug', slugFromName(value), { dontUpdateMeta: true });
                }
              },
            }}
          />
          <InputField
            form={form}
            name="slug"
            label="Slug"
            required
            description="In its tools URL, /mcp/w/<slug>, and its agents' names. It cannot change later."
            validators={{ onChange: ({ value }) => slugError(value) }}
          />
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton createLabel="Create workspace" />
        </>
      )}
    />
  );
}

/** The New workspace button, and its dialog while it is open. */
export function NewWorkspaceButton() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <Button variant="info" iconSlot={<Plus />} onClick={() => setIsOpen(true)} content="New workspace" />
      {isOpen ? <NewWorkspaceDialog onOpenChange={setIsOpen} /> : null}
    </>
  );
}
