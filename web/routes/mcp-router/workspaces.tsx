import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { McpWorkspacesDocument } from '@/__generated__/mcp-router';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { RowMeta } from '@/components/row-meta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Layers, Plus } from '@/components/ui/icons';
import { formatCount } from '@/lib/format';
import { request } from '@/lib/gql';
import { shownText } from '@/lib/text';
import { mcpKeys } from '@/tools/query-keys';
import { workspaceMcpPath } from '@/tools/shapes';
import { WorkspaceDialog } from '@/tools/workspace-dialog';

/** Every mcp-router workspace: chosen servers behind an endpoint of their own. */
export function WorkspacesRoute() {
  const navigate = useNavigate();
  const [isCreating, setIsCreating] = useState(false);
  const workspaces = useQuery({
    queryKey: mcpKeys.workspaceList,
    queryFn: () => request('mcp-router', McpWorkspacesDocument),
  });
  const rows = workspaces.data?.workspaces ?? [];
  const add = (
    <Button variant="positive" iconSlot={<Plus />} onClick={() => setIsCreating(true)} content="New workspace" />
  );

  return (
    <PageLayout
      width="page"
      title="MCP Workspaces"
      description="Servers chosen for one client, served together at /mcp/w/<slug> on mcp-router's address, each with what it runs with there."
      actionSlot={rows.length > 0 ? add : undefined}
      contentSlot={
        <>
          <LoadState
            query={workspaces}
            what="the workspaces"
            count={rows.length}
            emptySlot={
              <EmptyState
                iconSlot={<Layers />}
                title="No workspaces yet"
                description="Make one to give a client only the servers it needs, at an endpoint of its own."
                actionSlot={add}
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
                  contentSlot={rows.map((workspace) => {
                    return (
                      <ListItem
                        key={workspace.id}
                        title={workspace.name}
                        description={shownText(workspace.description)}
                        meta={
                          <RowMeta
                            facts={[
                              <span key="path" className="font-mono">
                                {workspaceMcpPath(workspace.slug)}
                              </span>,
                              formatCount(workspace.membersAggregate.count, 'server'),
                            ]}
                            badgesSlot={workspace.enabled ? undefined : <Badge variant="outline">Off</Badge>}
                          />
                        }
                        linkSlot={
                          <Link to="/mcp-router/workspaces/$workspaceId" params={{ workspaceId: workspace.id }} />
                        }
                      />
                    );
                  })}
                />
              }
            />
          ) : null}
          {isCreating ? (
            <WorkspaceDialog
              open
              onOpenChange={setIsCreating}
              onSaved={(saved) =>
                void navigate({ to: '/mcp-router/workspaces/$workspaceId', params: { workspaceId: saved.id } })
              }
            />
          ) : null}
        </>
      }
    />
  );
}
