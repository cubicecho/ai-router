import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { type PoolFieldsFragment, PoolLoadDocument, type PoolLoadQuery } from '@/__generated__/llm-router';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { RowMeta } from '@/components/row-meta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Pencil } from '@/components/ui/icons';
import { formatCount } from '@/lib/format';
import { request } from '@/lib/gql';
import { llmKeys } from './query-keys';
import { TargetsDialog } from './targets-dialog';

/** How often the load per target is read again while the targets are shown. */
const LOAD_REFRESH_MS = 3_000;

/** One target's entry in a pool's load. */
type TargetLoad = PoolLoadQuery['poolLoad'][number];

/**
 * Says how busy a target is, or why the pool skips it.
 *
 * @param load - The target's entry in the pool's load; undefined before it has arrived.
 * @returns One line for under the target's name.
 */
function loadLine(load: TargetLoad | undefined): string {
  if (load === undefined) {
    return 'Load not known yet.';
  }
  if (load.available === false) {
    return 'Its provider is off or gone, so the pool skips it.';
  }
  return `${formatCount(load.inFlight, 'call')} in flight`;
}

/** What the targets section is given. */
export interface PoolTargetsSectionProps {
  /** The pool, with its targets in order. */
  pool: PoolFieldsFragment;
  /** Every provider a target may name. */
  providers: readonly { id: string; name: string }[];
}

/**
 * A pool's targets in the order it lists them, with the calls each has in flight now, and the dialog that edits
 * them. Untitled: it is the Targets tab's whole pane, and the tab names it.
 */
export function PoolTargetsSection({ pool, providers }: PoolTargetsSectionProps) {
  const [isEditing, setIsEditing] = useState(false);
  const load = useQuery({
    queryKey: llmKeys.poolLoad(pool.id),
    queryFn: () => request('llm-router', PoolLoadDocument, { id: pool.id }),
    refetchInterval: LOAD_REFRESH_MS,
    meta: { quiet: true },
  });
  const edit = (
    <Button
      variant="outline"
      size="sm"
      iconSlot={<Pencil />}
      onClick={() => setIsEditing(true)}
      content="Edit targets"
    />
  );

  return (
    <CardLayout
      level={2}
      description="Where its calls go: the same model on each server that runs it, picked by the pool's strategy. A target listed twice takes twice the calls."
      actionSlot={pool.targets.length > 0 ? edit : undefined}
      contentSlot={
        <>
          {pool.targets.length === 0 ? (
            <EmptyState compact title="No targets yet, so calls naming it are refused." actionSlot={edit} />
          ) : (
            <List
              label="Targets"
              contentSlot={pool.targets.map((target, index) => {
                // The load lists the targets in the pool's order.
                const targetLoad = load.data?.poolLoad[index];
                return (
                  <ListItem
                    key={target.id}
                    title={`${target.provider.name}/${target.model}`}
                    titleClassName="font-mono"
                    description={loadLine(targetLoad)}
                    linkSlot={
                      <Link to="/llm-router/providers/$providerId" params={{ providerId: target.provider.id }} />
                    }
                    meta={
                      <RowMeta
                        badgesSlot={
                          targetLoad?.available === false ? <Badge variant="warning-soft">Skipped</Badge> : undefined
                        }
                      />
                    }
                  />
                );
              })}
            />
          )}
          <TargetsDialog
            key={pool.targets.map((target) => target.id).join()}
            open={isEditing}
            onOpenChange={setIsEditing}
            pool={pool}
            providers={providers}
          />
        </>
      }
    />
  );
}
