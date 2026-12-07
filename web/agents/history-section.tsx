import { useState } from 'react';
import type { AgentRevisionFieldsFragment } from '@/__generated__/agent-router';
import { CardLayout } from '@/components/card-layout';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { RowMeta } from '@/components/row-meta';
import { Button } from '@/components/ui/button';
import { Eye, Undo2 } from '@/components/ui/icons';
import { StatusBadge, type StatusLook } from '@/components/ui/status-badge';
import { formatDateTime } from '@/lib/format';
import { RevisionDialog } from './revision-dialog';
import { RevisionStanding, standingOf, whoOf } from './revisions';
import { usePromoteRevision } from './use-promote-revision';

/** What the history is given. */
export interface HistorySectionProps {
  /** The live revision's id, or null when none is. */
  liveRevisionId: string | null;
  /** Every revision, newest first. */
  revisions: readonly AgentRevisionFieldsFragment[];
}

/** The badge for each standing. Retired was live once; a draft never has been. */
const STANDINGS = {
  [RevisionStanding.Live]: { label: 'Live', variant: 'positive-soft' },
  [RevisionStanding.Retired]: { label: 'Retired', variant: 'secondary' },
  [RevisionStanding.Draft]: { label: 'Draft', variant: 'info-soft' },
} as const satisfies Record<RevisionStanding, StatusLook>;

/**
 * Every revision of an agent, newest first. A retired one can go live again; a draft is promoted from Drafts.
 * Untitled: its tab names it.
 */
export function HistorySection({ liveRevisionId, revisions }: HistorySectionProps) {
  const [viewing, setViewing] = useState<AgentRevisionFieldsFragment | null>(null);
  const promote = usePromoteRevision();
  const live = revisions.find((revision) => revision.id === liveRevisionId);

  return (
    <CardLayout
      level={2}
      description="Every revision kept, drafts included. Making a retired one live again rolls the agent back; nothing is lost."
      contentSlot={
        <>
          <List
            label="Revisions"
            contentSlot={revisions.map((revision) => {
              const standing = standingOf(revision, liveRevisionId);
              const isOlder = live !== undefined && revision.number < live.number;
              const said = `${whoOf(revision)}, ${formatDateTime(revision.createdAt)}`;
              return (
                <ListItem
                  key={revision.id}
                  title={`Revision ${revision.number}`}
                  description={revision.message === '' ? said : `${revision.message} · ${said}`}
                  meta={<RowMeta badgesSlot={<StatusBadge status={standing} statuses={STANDINGS} />} />}
                  actionSlot={
                    standing === RevisionStanding.Live ? null : (
                      <>
                        <Button
                          variant="outline"
                          size="icon-sm"
                          aria-label={`View revision ${revision.number}`}
                          iconSlot={<Eye />}
                          onClick={() => setViewing(revision)}
                        />
                        {standing === RevisionStanding.Draft ? null : (
                          <Button
                            variant="outline"
                            size="sm"
                            iconSlot={isOlder ? <Undo2 /> : undefined}
                            loading={promote.isPending && promote.variables?.id === revision.id}
                            disabled={promote.isPending}
                            hint={
                              isOlder
                                ? `Rolls the agent back from revision ${live.number}, which stays in the history.`
                                : 'Runs use it from their next request.'
                            }
                            onClick={() => promote.mutate(revision)}
                            content={isOlder ? 'Roll back to this' : 'Promote'}
                          />
                        )}
                      </>
                    )
                  }
                />
              );
            })}
          />
          {viewing === null ? null : (
            <RevisionDialog
              key={viewing.id}
              open
              onOpenChange={(open) => (open ? undefined : setViewing(null))}
              revision={viewing}
            />
          )}
        </>
      }
    />
  );
}
