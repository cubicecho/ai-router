import { useMutation } from '@tanstack/react-query';
import { CreateWorkspaceAgentDocument, type WorkspaceAgentChoiceFragment } from '@/__generated__/agent-router';
import { SelectField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { formWrapperSlot } from '@/components/form-wrapper';
import { Button } from '@/components/ui/button';
import { PICKER_DEFAULTS } from '@/defaults';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { AGENT_CHANGE_KEYS } from './query-keys';
import { displayNameOf } from './shapes';

/** What the add dialog is given. */
export interface WorkspaceAgentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  /** The agents not offered here yet. */
  choices: readonly WorkspaceAgentChoiceFragment[];
}

/** Offers one more agent to the apps that call with this workspace's keys. */
export function WorkspaceAgentDialog({ open, onOpenChange, workspaceId, choices }: WorkspaceAgentDialogProps) {
  const invalidate = useInvalidate();
  const add = useMutation({
    mutationFn: (agentId: string) => request('agent-router', CreateWorkspaceAgentDocument, { workspaceId, agentId }),
    onSuccess: () => {
      void invalidate(...AGENT_CHANGE_KEYS);
      onOpenChange(false);
    },
  });
  const form = useAppForm({
    defaultValues: { agentId: '' },
    onSubmit: ({ value }) => add.mutateAsync(value.agentId).catch(() => undefined),
  });
  const options = choices.map((agent) => {
    const name = displayNameOf(agent);
    return { value: agent.id, label: name === agent.name ? name : `${name} (${agent.name})` };
  });

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title="Add an agent"
      description="Apps with this workspace's keys may run it from their next request."
      hasUnsavedChanges={() => !form.state.isDefaultValue}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <SelectField
          form={form}
          name="agentId"
          label="Agent"
          placeholder={options.length === 0 ? 'Every agent is offered here already' : 'Choose an agent'}
          options={options}
          searchable={options.length > PICKER_DEFAULTS.maxChoicesWithoutSearch}
          required
          validators={{ onChange: ({ value }) => (value === '' ? 'Choose an agent.' : undefined) }}
        />
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton content="Add agent" />
        </>
      )}
    />
  );
}
