import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { WorkspacesDocument } from '@/__generated__/llm-router';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { RowMeta } from '@/components/row-meta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { KeyRound, Plus } from '@/components/ui/icons';
import { formatCount, joinStats } from '@/lib/format';
import { request } from '@/lib/gql';
import { llmKeys } from '@/models/query-keys';
import { WorkspaceDialog } from '@/models/workspace-dialog';

/** Every workspace: a chosen set of providers and pools, served at its own OpenAI base URL. */
export function WorkspacesRoute() {
  const [isCreating, setIsCreating] = useState(false);
  const workspaces = useQuery({
    queryKey: llmKeys.workspaces,
    queryFn: () => request('llm-router', WorkspacesDocument),
  });
  const rows = workspaces.data?.workspaces ?? [];
  const create = (
    <Button variant="positive" iconSlot={<Plus />} onClick={() => setIsCreating(true)} content="New workspace" />
  );

  return (
    <PageLayout
      width="page"
      title="Workspaces"
      description="Each serves the providers and pools you choose at its own path on llm-router's address."
      actionSlot={rows.length > 0 ? create : undefined}
      contentSlot={
        <>
          <LoadState
            query={workspaces}
            what="the workspaces"
            count={rows.length}
            emptySlot={
              <EmptyState
                iconSlot={<KeyRound />}
                title="No workspaces yet"
                description="A workspace gives a team or an app its own base URL, serving only the models you choose."
                actionSlot={create}
              />
            }
          />
          {rows.length > 0 ? (
            <CardLayout
              level={2}
              title="All workspaces"
              contentSlot={
                <List
                  label="Workspaces"
                  contentSlot={rows.map((workspace) => (
                    <ListItem
                      key={workspace.id}
                      title={workspace.name}
                      description={<span className="font-mono">{workspace.path}</span>}
                      meta={
                        <RowMeta
                          facts={[
                            joinStats(
                              formatCount(workspace.membersAggregate.count, 'provider'),
                              formatCount(workspace.poolsAggregate.count, 'pool'),
                            ),
                          ]}
                          badgesSlot={workspace.enabled ? null : <Badge variant="outline">Off</Badge>}
                        />
                      }
                      linkSlot={
                        <Link to="/llm-router/workspaces/$workspaceId" params={{ workspaceId: workspace.id }} />
                      }
                    />
                  ))}
                />
              }
            />
          ) : null}
          {isCreating ? <WorkspaceDialog open onOpenChange={setIsCreating} workspace={null} /> : null}
        </>
      }
    />
  );
}
