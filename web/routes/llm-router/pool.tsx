import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { DeletePoolDocument, PoolDocument } from '@/__generated__/llm-router';
import { ConfirmButton } from '@/components/confirm-button';
import { DetailLoadPage } from '@/components/detail-load-page';
import { DetailTabBar, DetailTabPanel, DetailTabs, useDetailTab } from '@/components/detail-tabs';
import { PageLayout } from '@/components/page-layout';
import { PageTitle } from '@/components/page-title';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { ArrowLeft, Pencil } from '@/components/ui/icons';
import { forgetDeleted, invalidateAfterDelete } from '@/lib/deleted-record';
import { request } from '@/lib/gql';
import { shownText } from '@/lib/text';
import { PoolDialog } from '@/models/pool-dialog';
import { PoolTargetsSection } from '@/models/pool-targets-section';
import { affinityLabel, strategyLabel } from '@/models/pool-text';
import { llmKeys, POOL_CHANGE_KEYS } from '@/models/query-keys';
import { stateBadges } from '@/models/state-badges';
import { POOL_TABS, type PoolTab } from '@/models/tabs';

/** What each tab is called. */
const TAB_LABELS = {
  overview: 'Overview',
  targets: 'Targets',
} as const satisfies Record<PoolTab, string>;

/** One pool, in tabs: how it picks a target, and its targets with their load. */
export function PoolRoute() {
  const { poolId } = useParams({ from: '/app/llm-router/pools/$poolId' });
  const navigate = useNavigate({ from: '/llm-router/pools/$poolId' });
  const queryClient = useQueryClient();
  const [isEditing, setIsEditing] = useState(false);
  const pool = useQuery({
    queryKey: llmKeys.pool(poolId),
    queryFn: () => request('llm-router', PoolDocument, { id: poolId }),
  });
  const remove = useMutation({
    mutationFn: () => request('llm-router', DeletePoolDocument, { id: poolId }),
    onSuccess: async () => {
      void invalidateAfterDelete(queryClient, llmKeys.pool(poolId), POOL_CHANGE_KEYS);
      await navigate({ to: '/llm-router/pools' });
      forgetDeleted(queryClient, llmKeys.pool(poolId));
    },
  });
  const record = pool.data?.pool ?? undefined;
  const { tab, showTab } = useDetailTab(POOL_TABS);
  const back = (
    <Button
      variant="outline"
      size="sm"
      iconSlot={<ArrowLeft />}
      linkSlot={<Link to="/llm-router/pools" />}
      content="Pools"
    />
  );

  if (record === undefined) {
    return <DetailLoadPage title="Pool" backSlot={back} query={pool} what="this pool" notFoundLabel="Pool not found" />;
  }

  return (
    <DetailTabs
      value={tab}
      onValueChange={showTab}
      contentSlot={
        <PageLayout
          title={
            <PageTitle
              title={record.displayName ?? record.name}
              badgesSlot={stateBadges({ enabled: record.enabled })}
            />
          }
          description={shownText(record.description)}
          backSlot={back}
          width="page"
          actionSlot={
            <>
              <Button variant="outline" iconSlot={<Pencil />} onClick={() => setIsEditing(true)} content="Edit" />
              <ConfirmButton
                title={`Delete ${record.name}?`}
                description="Calls naming it are refused, and it leaves every workspace that serves it."
                requireText={record.name}
                loading={remove.isPending}
                onConfirm={() => remove.mutate()}
                content="Delete"
              />
            </>
          }
          headerBarSlot={
            <DetailTabBar
              tabs={POOL_TABS}
              labels={TAB_LABELS}
              label={`${record.displayName ?? record.name} sections`}
              trailingSlot={{ targets: <Badge variant="secondary">{record.targets.length}</Badge> }}
            />
          }
          contentSlot={
            <>
              <DetailTabPanel
                value="overview"
                contentSlot={
                  <PropertyList
                    contentSlot={
                      <>
                        <PropertyRow
                          label="Name"
                          value={record.name}
                          valueClassName="font-mono"
                          hint="What a client asks for as its model, in a workspace that serves the pool."
                          actionSlot={<CopyButton value={record.name} label="Copy name" />}
                        />
                        <PropertyRow label="Picks a target" value={strategyLabel(record.strategy)} />
                        <PropertyRow label="Conversations" value={affinityLabel(record.affinity)} />
                        <PropertyRow
                          label="Load factor"
                          value={record.maxLoadFactor === null ? 'Off' : `${record.maxLoadFactor}× the average`}
                        />
                        <PropertyRow label="Takes calls" value={record.enabled ? 'Yes' : 'No'} />
                      </>
                    }
                  />
                }
              />
              <DetailTabPanel
                value="targets"
                contentSlot={<PoolTargetsSection pool={record} providers={pool.data?.providers ?? []} />}
              />
              {isEditing ? <PoolDialog open onOpenChange={setIsEditing} pool={record} /> : null}
            </>
          }
        />
      }
    />
  );
}
