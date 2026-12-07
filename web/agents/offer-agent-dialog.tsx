import { useMutation } from '@tanstack/react-query';
import { CreateWorkspaceAgentDocument } from '@/__generated__/agent-router';
import { SelectField, type SelectOption, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { formWrapperSlot } from '@/components/form-wrapper';
import { Button } from '@/components/ui/button';
import { PICKER_DEFAULTS } from '@/defaults';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { AGENT_CHANGE_KEYS } from './query-keys';

/** Which side of an offering the dialog picks: a workspace for a given agent, or an agent for a given workspace. */
export type Offer = { picks: 'workspace'; agentId: string } | { picks: 'agent'; workspaceId: string };

/** What the dialog says for the side it picks. */
interface PickWords {
  description: string;
  label: string;
  placeholder: string;
  /** The placeholder when there is nothing left to pick. */
  nonePlaceholder: string;
  /** The field's error while nothing is picked. */
  missing: string;
  submitLabel: string;
}

/** The words for each side. */
const PICK_WORDS = {
  workspace: {
    description: "Apps with that workspace's keys may run it from their next request.",
    label: 'Workspace',
    placeholder: 'Choose a workspace',
    nonePlaceholder: 'Every workspace offers it already',
    missing: 'Choose a workspace.',
    submitLabel: 'Offer it',
  },
  agent: {
    description: "Apps with this workspace's keys may run it from their next request.",
    label: 'Agent',
    placeholder: 'Choose an agent',
    nonePlaceholder: 'Every agent is offered here already',
    missing: 'Choose an agent.',
    submitLabel: 'Add agent',
  },
} as const satisfies Record<Offer['picks'], PickWords>;

/** What the dialog is given. */
export interface OfferAgentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** The side already chosen, and which one the dialog picks. */
  offer: Offer;
  /** What may be picked: the workspaces not offering the agent yet, or the agents the workspace does not offer. */
  options: readonly SelectOption[];
}

/**
 * Pairs the side picked with the side given.
 *
 * @param offer - The side given.
 * @param pickedId - The id picked.
 * @returns The offering's workspace and agent.
 */
function pairOf(offer: Offer, pickedId: string): { workspaceId: string; agentId: string } {
  return offer.picks === 'workspace'
    ? { workspaceId: pickedId, agentId: offer.agentId }
    : { workspaceId: offer.workspaceId, agentId: pickedId };
}

/** Offers an agent in a workspace, so the apps calling with that workspace's keys may run it. */
export function OfferAgentDialog({ open, onOpenChange, title, offer, options }: OfferAgentDialogProps) {
  const invalidate = useInvalidate();
  const words = PICK_WORDS[offer.picks];
  const add = useMutation({
    mutationFn: (pickedId: string) => request('agent-router', CreateWorkspaceAgentDocument, pairOf(offer, pickedId)),
    onSuccess: () => {
      void invalidate(...AGENT_CHANGE_KEYS);
      onOpenChange(false);
    },
  });
  const form = useAppForm({
    defaultValues: { pickedId: '' },
    onSubmit: ({ value }) => add.mutateAsync(value.pickedId).catch(() => undefined),
  });

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={words.description}
      hasUnsavedChanges={() => !form.state.isDefaultValue}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <SelectField
          form={form}
          name="pickedId"
          label={words.label}
          placeholder={options.length === 0 ? words.nonePlaceholder : words.placeholder}
          options={options}
          searchable={options.length > PICKER_DEFAULTS.maxChoicesWithoutSearch}
          required
          validators={{ onChange: ({ value }) => (value === '' ? words.missing : undefined) }}
        />
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton content={words.submitLabel} />
        </>
      )}
    />
  );
}
