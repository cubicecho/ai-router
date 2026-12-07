import { useStore } from '@tanstack/react-form';
import { useMutation } from '@tanstack/react-query';
import {
  CreateWorkspaceDocument,
  UpdateWorkspaceDocument,
  type WorkspaceFieldsFragment,
} from '@/__generated__/llm-router';
import { InputField, SwitchField, TextareaField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { request } from '@/lib/gql';
import { useInvalidate } from './invalidate';
import { NAME_HINT, NAME_PATTERN, slugify, workspacePath } from './names';
import { llmKeys, WORKSPACE_CHANGE_KEYS } from './query-keys';

/** What a saved workspace's fields are. */
interface WorkspaceValues {
  name: string;
  slug: string;
  description: string;
  enabled: boolean;
}

/** What the workspace dialog is given. */
export interface WorkspaceDialogProps {
  /** Whether the dialog is showing. */
  open: boolean;
  /** Called when the dialog asks to open or close. */
  onOpenChange: (open: boolean) => void;
  /** The workspace to edit, or null to make one. */
  workspace: WorkspaceFieldsFragment | null;
  /** Called with the workspace once it is saved. */
  onSaved?: (workspace: WorkspaceFieldsFragment) => void;
}

/**
 * Makes or edits a workspace: its name, the slug its endpoint is under, and whether it answers. A new workspace's
 * slug follows its name until one is typed.
 */
export function WorkspaceDialog({ open, onOpenChange, workspace, onSaved }: WorkspaceDialogProps) {
  const invalidate = useInvalidate();
  const isEdit = workspace !== null;
  const save = useMutation({
    mutationFn: async (values: WorkspaceValues) => {
      if (workspace === null) {
        return (await request('llm-router', CreateWorkspaceDocument, { values })).createWorkspace;
      }
      const { updateWorkspace } = await request('llm-router', UpdateWorkspaceDocument, {
        id: workspace.id,
        set: values,
      });
      if (updateWorkspace === null) {
        throw new Error('That workspace is gone. Someone may have deleted it.');
      }
      return updateWorkspace;
    },
    onSuccess: (saved) => {
      // A new slug moves the workspace's counts, which are reported under it.
      void invalidate(...WORKSPACE_CHANGE_KEYS, llmKeys.usage);
      onOpenChange(false);
      onSaved?.(saved);
    },
  });
  const form = useAppForm({
    defaultValues: {
      name: workspace?.name ?? '',
      slug: workspace?.slug ?? '',
      description: workspace?.description ?? '',
      enabled: workspace?.enabled ?? true,
    },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        name: value.name.trim(),
        slug: value.slug.trim() === '' ? slugify(value.name) : value.slug.trim(),
        description: value.description,
        enabled: value.enabled,
      }),
  });
  const name = useStore(form.store, (state) => state.values.name);
  const typedSlug = useStore(form.store, (state) => state.values.slug).trim();
  const slug = typedSlug === '' && isEdit === false ? slugify(name) : typedSlug;
  const isSlugValid = NAME_PATTERN.test(slug);
  const isMoved = isEdit && isSlugValid && slug !== workspace.slug;
  let pathHint = 'Clients use the path its name gives, once it has one.';
  if (isSlugValid) {
    pathHint = `Clients use ${workspacePath(slug)} on llm-router's address${isMoved ? ': changing the slug moves it.' : '.'}`;
  }

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? `Edit ${workspace.name}` : 'New workspace'}
      description="A workspace serves the models of the providers and pools you choose, at its own OpenAI base URL."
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
            required
            validators={{
              onChange: ({ value }) => (value.trim() === '' ? 'Give the workspace a name.' : undefined),
            }}
          />
          <InputField
            form={form}
            name="slug"
            label={isEdit ? 'Slug' : 'Slug (optional)'}
            placeholder={isEdit ? undefined : slugify(name)}
            description={pathHint}
            required={isEdit}
            validators={{
              onChangeListenTo: ['name'],
              onChange: ({ value, fieldApi }) => {
                const effective =
                  value.trim() === '' && isEdit === false ? slugify(fieldApi.form.getFieldValue('name')) : value.trim();
                return NAME_PATTERN.test(effective) ? undefined : NAME_HINT;
              },
            }}
          />
          <TextareaField form={form} name="description" label="Description" rows={2} />
          <SwitchField
            form={form}
            name="enabled"
            label="Answers calls"
            description="Off, its endpoint answers 404, and nothing is deleted."
          />
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton requireChanges={isEdit} content={isEdit ? 'Save changes' : 'Create workspace'} />
        </>
      )}
    />
  );
}
