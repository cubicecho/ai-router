import { useMutation } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { CreateSpaceDocument } from '@/__generated__/graphql';
import { InputField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { formWrapperSlot } from '@/components/form-wrapper';
import { Button } from '@/components/ui/button';
import { Plus } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { SPACES_QUERY_KEYS } from '@/spaces/query-keys';
import { slugError, slugFromName } from '@/spaces/settings/slug';

/** What the new-space dialog is given. */
export interface NewSpaceDialogProps {
  onOpenChange: (open: boolean) => void;
}

/**
 * Makes a space from a name and a slug, then opens its settings.
 *
 * @param props - The close.
 * @returns The dialog.
 */
export function NewSpaceDialog({ onOpenChange }: NewSpaceDialogProps) {
  const invalidate = useInvalidate();
  const navigate = useNavigate();
  const create = useMutation({
    mutationFn: (values: { name: string; slug: string }) => request(CreateSpaceDocument, { values }),
    onSuccess: async ({ createSpace }) => {
      await invalidate(SPACES_QUERY_KEYS.all);
      onOpenChange(false);
      await navigate({ to: '/spaces/$slug/settings', params: { slug: createSpace.slug } });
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
      title="New space"
      description="A place for tasks, with its own models, servers, runners and URLs."
      hasUnsavedChanges={() => !form.state.isDefaultValue}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <>
          <InputField
            form={form}
            name="name"
            label="Name"
            required
            validators={{ onChange: ({ value }) => (value.trim() === '' ? 'Name the space.' : undefined) }}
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
            description="In its URLs, /s/<slug>/v1 and /s/<slug>/mcp. It cannot change later."
            validators={{ onChange: ({ value }) => slugError(value) }}
          />
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton createLabel="Create space" />
        </>
      )}
    />
  );
}

/** The New space button, and its dialog while it is open. */
export function NewSpaceButton() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <Button variant="info" iconSlot={<Plus />} onClick={() => setIsOpen(true)} content="New space" />
      {isOpen ? <NewSpaceDialog onOpenChange={setIsOpen} /> : null}
    </>
  );
}
