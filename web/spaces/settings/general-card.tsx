import { useMutation } from '@tanstack/react-query';
import { UpdateSpaceDocument } from '@/__generated__/graphql';
import { InputField, TextareaField, useAppForm } from '@/components/app-form';
import { CardLayout } from '@/components/card-layout';
import { formWrapperSlot } from '@/components/form-wrapper';
import { useToast } from '@/components/ui/toast';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { SPACES_QUERY_KEYS } from '@/spaces/query-keys';
import type { SettingsSpace } from '@/spaces/settings/types';

/** What the general card is given. */
export interface GeneralCardProps {
  space: SettingsSpace;
}

/**
 * The space's name and system prompt, as a form with Save.
 *
 * @param props - The space.
 * @returns The card.
 */
export function GeneralCard({ space }: GeneralCardProps) {
  const invalidate = useInvalidate();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (set: { name: string; systemPrompt: string | null }) =>
      request(UpdateSpaceDocument, { id: space.id, set }),
    onSuccess: async () => {
      await invalidate(SPACES_QUERY_KEYS.all);
      toast('Saved', 'positive');
    },
  });
  const form = useAppForm({
    defaultValues: { name: space.name, systemPrompt: space.systemPrompt ?? '' },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        name: value.name.trim(),
        systemPrompt: value.systemPrompt.trim() === '' ? null : value.systemPrompt,
      }),
  });
  return (
    <CardLayout
      level={2}
      title="General"
      description={`Its slug, ${space.slug}, is in its URLs and cannot change.`}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <>
          <InputField
            form={form}
            name="name"
            label="Name"
            required
            validators={{ onChange: ({ value }) => (value.trim() === '' ? 'Name the space.' : undefined) }}
          />
          <TextareaField
            form={form}
            name="systemPrompt"
            label="System prompt"
            rows={6}
            description="Given to every run of the space's tasks, before the conversation."
          />
        </>
      }
      footerActionsSlot={<form.SubmitButton isEdit requireChanges />}
    />
  );
}
