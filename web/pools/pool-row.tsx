import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  DeletePoolDocument,
  type PoolFieldsFragment,
  PoolLoadDocument,
  type PoolLoadQuery,
  PoolsAffinityEnum,
  PoolTargetOutcome,
  SavePoolDocument,
} from '@/__generated__/graphql';
import { CollapsibleRow } from '@/components/collapsible-row';
import { ConfirmButton } from '@/components/confirm-button';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/toast';
import { MS_PER_SECOND } from '@/consts';
import { POOLS_PAGE_DEFAULTS } from '@/defaults';
import { formatAgo, formatCount, joinStats } from '@/lib/format';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { labelOf, STRATEGY_OPTIONS } from '@/pools/pool-text';
import { POOLS_QUERY_KEYS } from '@/pools/query-keys';
import { WORKSPACES_QUERY_KEYS } from '@/workspaces/query-keys';

/** What a pool's row is given. */
export interface PoolRowProps {
  pool: PoolFieldsFragment;
  /** Opens the edit dialog on it. */
  onEdit: () => void;
}

/** One target's load, as `poolLoad` answers it. */
type TargetLoad = PoolLoadQuery['poolLoad'][number];

/**
 * How a target's last request went, as a badge with its word, so the colour is never the only sign.
 *
 * @param props - The target's load.
 * @returns The badge, or nothing when no request has ended.
 */
function OutcomeBadge({ load }: { load: TargetLoad }) {
  if (load.lastOutcome === null || load.lastOutcome === undefined) {
    return null;
  }
  const isOk = load.lastOutcome === PoolTargetOutcome.Ok;
  return (
    <Badge variant={isOk ? 'positive-soft' : 'destructive-soft'}>{isOk ? 'Last call ok' : 'Last call failed'}</Badge>
  );
}

/**
 * A pool's targets with what each has in flight now and how its last call went, asked for again every few seconds
 * while it is shown.
 *
 * @param props - The pool's name.
 * @returns The list.
 */
function PoolLoadList({ name }: { name: string }) {
  const load = useQuery({
    queryKey: POOLS_QUERY_KEYS.load(name),
    queryFn: ({ signal }) => request(PoolLoadDocument, { name }, signal),
    refetchInterval: POOLS_PAGE_DEFAULTS.loadPollSeconds * MS_PER_SECOND,
  });
  const targets = load.data?.poolLoad ?? [];
  return (
    <>
      <LoadState
        query={load}
        what="the load"
        count={targets.length}
        emptySlot={<EmptyState compact title="No targets." />}
      />
      {targets.length === 0 ? null : (
        <List
          label={`${name}'s targets`}
          contentSlot={targets.map((target) => (
            <ListItem
              key={`${target.providerId}\n${target.model}`}
              title={`${target.providerName}/${target.model}`}
              titleClassName="font-mono"
              description={joinStats(
                target.providerEnabled ? null : 'Provider off: skipped',
                `${formatCount(target.inFlight, 'call')} in flight`,
                target.lastOutcomeAt == null ? 'No call ended yet' : `Last ended ${formatAgo(target.lastOutcomeAt)}`,
              )}
              meta={<OutcomeBadge load={target} />}
            />
          ))}
        />
      )}
    </>
  );
}

/**
 * One pool: its name, how it places calls, its targets, a switch that turns it on or off beside Edit and Delete, and,
 * opened, each target's live load.
 *
 * @param props - The pool and its edit.
 * @returns The row.
 */
export function PoolRow({ pool, onEdit }: PoolRowProps) {
  const invalidate = useInvalidate();
  const toast = useToast();
  const [isOpen, setIsOpen] = useState(false);
  const remove = useMutation({
    mutationFn: () => request(DeletePoolDocument, { id: pool.id }),
    meta: { success: 'Deleted' },
    onSuccess: () => void invalidate(POOLS_QUERY_KEYS.all),
  });
  const turn = useMutation({
    mutationFn: (enabled: boolean) =>
      request(SavePoolDocument, {
        id: pool.id,
        name: pool.name,
        strategy: pool.strategy,
        affinity: pool.affinity,
        maxLoadFactor: pool.maxLoadFactor ?? null,
        enabled,
        targets: pool.targets.map(({ providerId, model }) => ({ providerId, model })),
      }),
    onSuccess: (_answer, enabled) => {
      toast(enabled ? `${pool.name} is on` : `${pool.name} is off`, 'positive');
      void invalidate(POOLS_QUERY_KEYS.all);
      void invalidate(WORKSPACES_QUERY_KEYS.all);
    },
  });
  const isEnabled = turn.isPending ? turn.variables : pool.enabled;
  return (
    <CollapsibleRow
      open={isOpen}
      onOpenChange={setIsOpen}
      title={<span className="font-mono">{pool.name}</span>}
      description={joinStats(
        isEnabled ? null : 'Off',
        labelOf(STRATEGY_OPTIONS, pool.strategy),
        pool.affinity === PoolsAffinityEnum.Sticky ? 'Sticky' : 'Not sticky',
        pool.maxLoadFactor == null ? null : `Max load ×${pool.maxLoadFactor}`,
        formatCount(pool.targets.length, 'target'),
      )}
      actionSlot={
        <>
          <Switch
            checked={isEnabled}
            disabled={turn.isPending}
            aria-label={`${pool.name} turned on`}
            onCheckedChange={(checked) => turn.mutate(checked)}
          />
          <Button variant="outline" size="sm" onClick={onEdit} content="Edit" />
          <ConfirmButton
            size="sm"
            title={`Delete ${pool.name}?`}
            description="Apps calling it get model_not_found, and runners that name it stop working."
            loading={remove.isPending}
            onConfirm={() => remove.mutate()}
            content="Delete"
          />
        </>
      }
      contentSlot={isOpen ? <PoolLoadList name={pool.name} /> : null}
    />
  );
}
