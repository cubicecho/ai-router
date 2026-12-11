import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { type PoolFieldsFragment, PoolsDocument, ProvidersDocument } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { LoadState } from '@/components/load-state';
import { Button } from '@/components/ui/button';
import { Layers, Plus } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { PoolDialog } from '@/pools/pool-dialog';
import { PoolRow } from '@/pools/pool-row';
import { POOLS_QUERY_KEYS } from '@/pools/query-keys';
import { PROVIDERS_QUERY_KEYS } from '@/providers/query-keys';
import { SettingsTabLayout } from '@/shell/settings-tab-layout';

/** Which dialog is open: none, a new pool, or one pool. */
type Editing = { kind: 'none' } | { kind: 'new' } | { kind: 'edit'; pool: PoolFieldsFragment };

/** The pools: add, edit, turn on or off and delete, and each one's targets with their live load. */
export function PoolsRoute() {
  const pools = useQuery({ queryKey: POOLS_QUERY_KEYS.list, queryFn: () => request(PoolsDocument) });
  const providers = useQuery({ queryKey: PROVIDERS_QUERY_KEYS.list, queryFn: () => request(ProvidersDocument) });
  const [editing, setEditing] = useState<Editing>({ kind: 'none' });
  const rows = pools.data?.pools ?? [];
  const add = (
    <Button variant="info" iconSlot={<Plus />} onClick={() => setEditing({ kind: 'new' })} content="New pool" />
  );
  return (
    <SettingsTabLayout
      description="One model name on /v1 over several providers' models. A call that names a pool goes to one of its targets; agent-core and opencode runners can run on one."
      actionSlot={rows.length > 0 ? add : undefined}
      contentSlot={
        <>
          <LoadState
            query={pools}
            what="the pools"
            count={rows.length}
            emptySlot={
              <EmptyState
                title="No pools yet"
                iconSlot={<Layers />}
                description="Add one to spread calls over several providers serving the same model, or to keep a conversation on the one that has its cache."
                actionSlot={add}
              />
            }
          />
          {rows.length > 0 ? (
            <CardLayout
              level={2}
              title="All pools"
              contentSlot={
                <List
                  label="Pools"
                  contentSlot={rows.map((pool) => (
                    <PoolRow key={pool.id} pool={pool} onEdit={() => setEditing({ kind: 'edit', pool })} />
                  ))}
                />
              }
            />
          ) : null}
          {editing.kind === 'none' ? null : (
            <PoolDialog
              key={editing.kind === 'edit' ? editing.pool.id : 'new'}
              open
              onOpenChange={(open) => {
                if (!open) {
                  setEditing({ kind: 'none' });
                }
              }}
              pool={editing.kind === 'edit' ? editing.pool : null}
              providers={providers.data?.providers ?? []}
            />
          )}
        </>
      }
    />
  );
}
