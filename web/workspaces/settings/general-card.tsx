import { useMutation } from '@tanstack/react-query';
import { UpdateWorkspaceDocument } from '@/__generated__/graphql';
import { InputField, useAppForm } from '@/components/app-form';
import { CardLayout } from '@/components/card-layout';
import { formWrapperSlot } from '@/components/form-wrapper';
import { useToast } from '@/components/ui/toast';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { WORKSPACES_QUERY_KEYS } from '@/workspaces/query-keys';
import type { SettingsWorkspace } from '@/workspaces/settings/types';

/** What the general card is given. */
export interface GeneralCardProps {
  workspace: SettingsWorkspace;
}

/**
 * The workspace's name, as a form with Save.
 *
 * @param props - The workspace.
 * @returns The card.
 */
export function GeneralCard({ workspace }: GeneralCardProps) {
  const invalidate = useInvalidate();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (set: { name: string }) => request(UpdateWorkspaceDocument, { id: workspace.id, set }),
    onSuccess: async () => {
      await invalidate(WORKSPACES_QUERY_KEYS.all);
      toast('Saved', 'positive');
    },
  });
  const form = useAppForm({
    defaultValues: { name: workspace.name },
    onSubmit: ({ value }) => save.mutateAsync({ name: value.name.trim() }),
  });
  return (
    <CardLayout
      level={2}
      title="General"
      description={`Its slug, ${workspace.slug}, is in its URLs and cannot change.`}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <InputField
          form={form}
          name="name"
          label="Name"
          required
          validators={{ onChange: ({ value }) => (value.trim() === '' ? 'Name the workspace.' : undefined) }}
        />
      }
      footerActionsSlot={<form.SubmitButton isEdit requireChanges />}
    />
  );
}
