import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { SetWorkspacePoolsDocument, type WorkspaceFieldsFragment } from '@/__generated__/llm-router';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { RowMeta, rowNameFact } from '@/components/row-meta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { WORKSPACE_CHANGE_KEYS } from './query-keys';

/** A pool a workspace may serve, as the section reads it. */
export interface ServedPool {
  id: string;
  name: string;
  displayName: string | null;
  enabled: boolean;
}

/** What the pools section is given. */
export interface WorkspacePoolsSectionProps {
  /** The workspace whose pools the section edits. */
  workspace: WorkspaceFieldsFragment;
  /** Every pool it may serve. */
  pools: readonly ServedPool[];
}

/**
 * The pools a workspace serves: every pool with a switch that puts it in the workspace. A pool brings its own
 * targets, so their providers need not be the workspace's. A switch saves at once. Untitled: its tab names it.
 */
export function WorkspacePoolsSection({ workspace, pools }: WorkspacePoolsSectionProps) {
  const invalidate = useInvalidate();
  const setPools = useMutation({
    mutationFn: (poolIds: string[]) =>
      request('llm-router', SetWorkspacePoolsDocument, { workspaceId: workspace.id, poolIds }),
    onSuccess: () => invalidate(...WORKSPACE_CHANGE_KEYS),
  });
  const served = workspace.pools.map((pool) => pool.id);

  return (
    <CardLayout
      level={2}
      description="The pools this workspace serves, each asked for by its name. A pool brings its own targets."
      contentSlot={
        pools.length === 0 ? (
          <EmptyState
            compact
            title="No pools yet."
            actionSlot={
              <Button variant="outline" size="sm" linkSlot={<Link to="/llm-router/pools" />} content="Add a pool" />
            }
          />
        ) : (
          <List
            label="Pools"
            contentSlot={pools.map((pool) => {
              const isServed = served.includes(pool.id);
              const label = pool.displayName ?? pool.name;
              return (
                <ListItem
                  key={pool.id}
                  title={label}
                  meta={
                    <RowMeta
                      facts={[rowNameFact(pool.displayName, pool.name)]}
                      badgesSlot={pool.enabled ? undefined : <Badge variant="outline">Off</Badge>}
                    />
                  }
                  actionSlot={
                    <Switch
                      checked={isServed}
                      // Each save sends the whole list: a second sent before the first lands would undo it.
                      disabled={setPools.isPending}
                      aria-label={`Serve ${label}`}
                      onCheckedChange={(isOn) => {
                        const others = served.filter((id) => id !== pool.id);
                        setPools.mutate(isOn ? [...others, pool.id] : others);
                      }}
                    />
                  }
                />
              );
            })}
          />
        )
      }
    />
  );
}
