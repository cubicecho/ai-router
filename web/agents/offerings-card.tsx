import { useMutation } from '@tanstack/react-query';
import { type ReactElement, type ReactNode, useState } from 'react';
import { DeleteWorkspaceAgentDocument } from '@/__generated__/agent-router';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState, type LoadStateProps } from '@/components/load-state';
import { Button } from '@/components/ui/button';
import { Plus } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { OfferAgentDialog, type OfferAgentDialogProps } from './offer-agent-dialog';
import { AGENT_CHANGE_KEYS } from './query-keys';

/** One offering as a row, named for its other side: the workspace on an agent's page, the agent on a workspace's. */
export interface OfferingRow {
  /** The offering's own id, which removing it takes. */
  id: string;
  title: string;
  meta?: ReactNode | undefined;
  /** Opens the other side's page; absent once it is deleted. */
  linkSlot?: ReactElement | undefined;
  /** The question removing it asks. */
  removeTitle: string;
}

/** The Add button over the list, which opens the dialog. */
export interface OfferingAdd {
  label: string;
  disabled: boolean;
  /** Why it is disabled, when it is. */
  hint?: string | undefined;
}

/** What the card is given. */
export interface OfferingsCardProps {
  description: string;
  /** The list's accessible name. */
  listLabel: string;
  rows: readonly OfferingRow[];
  /** What removing an offering does, under its question. */
  removeDescription: string;
  /** The rows' own query, when the card's caller reads them apart from the page: its state stands above the list. */
  load?: Pick<LoadStateProps, 'query' | 'what'> | undefined;
  /** What the card says with no rows. */
  emptyTitle: string;
  /** Whether the empty card offers the Add button too. */
  isAddableWhenEmpty: boolean;
  add: OfferingAdd;
  /** What the dialog that adds one says and offers. */
  dialog: Omit<OfferAgentDialogProps, 'open' | 'onOpenChange'>;
}

/**
 * The offerings on one side, an agent's workspaces or a workspace's agents: each removed on its own, and the dialog
 * that adds one. Untitled: its tab names it.
 */
export function OfferingsCard({
  description,
  listLabel,
  rows,
  removeDescription,
  load,
  emptyTitle,
  isAddableWhenEmpty,
  add,
  dialog,
}: OfferingsCardProps) {
  const invalidate = useInvalidate();
  const [isAdding, setIsAdding] = useState(false);
  const remove = useMutation({
    mutationFn: (id: string) => request('agent-router', DeleteWorkspaceAgentDocument, { id }),
    onSuccess: () => void invalidate(...AGENT_CHANGE_KEYS),
  });
  const addButton = (
    <Button
      variant="positive"
      size="sm"
      iconSlot={<Plus />}
      onClick={() => setIsAdding(true)}
      disabled={add.disabled}
      hint={add.hint}
      content={add.label}
    />
  );
  const empty = <EmptyState compact title={emptyTitle} actionSlot={isAddableWhenEmpty ? addButton : undefined} />;

  return (
    <CardLayout
      level={2}
      description={description}
      actionSlot={rows.length > 0 ? addButton : undefined}
      contentSlot={
        <>
          {load === undefined ? null : (
            <LoadState compact query={load.query} what={load.what} count={rows.length} emptySlot={empty} />
          )}
          {load === undefined && rows.length === 0 ? empty : null}
          <List
            label={listLabel}
            contentSlot={rows.map((row) => (
              <ListItem
                key={row.id}
                title={row.title}
                meta={row.meta}
                linkSlot={row.linkSlot}
                actionSlot={
                  <ConfirmButton
                    size="sm"
                    title={row.removeTitle}
                    description={removeDescription}
                    confirmLabel="Remove"
                    onConfirm={() => remove.mutate(row.id)}
                    content="Remove"
                  />
                }
              />
            ))}
          />
          {isAdding ? <OfferAgentDialog open onOpenChange={setIsAdding} {...dialog} /> : null}
        </>
      }
    />
  );
}
