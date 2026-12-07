import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { McpDeleteWorkspaceDocument, McpWorkspaceDocument } from '@/__generated__/mcp-router';
import { ConfirmButton } from '@/components/confirm-button';
import { DetailTabBar, DetailTabPanel, DetailTabs, useDetailTab } from '@/components/detail-tabs';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { PageTitle } from '@/components/page-title';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { ArrowLeft, Pencil } from '@/components/ui/icons';
import { forgetDeleted, invalidateAfterDelete } from '@/lib/deleted-record';
import { request } from '@/lib/gql';
import { ActivitySection } from '@/tools/activity-section';
import { SCOPE_WORKSPACE } from '@/tools/capability-scope';
import { MembersSection } from '@/tools/members-section';
import { PromptsSection } from '@/tools/prompts-section';
import { ResourcesSection } from '@/tools/resources-section';
import { WORKSPACE_TAB_LABELS, WORKSPACE_TABS } from '@/tools/server-tabs';
import { workspaceMcpPath } from '@/tools/shapes';
import { ToolsSection } from '@/tools/tools-section';
import { WorkspaceDialog } from '@/tools/workspace-dialog';
import { saveInputOf, useSaveWorkspace } from '@/tools/workspace-save';

/**
 * One mcp-router workspace, in tabs: its endpoint and servers, then what they offer through it, each to try, and the
 * calls made through it.
 */
export function WorkspaceRoute() {
  const { workspaceId } = useParams({ from: '/app/mcp-router/workspaces/$workspaceId' });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [isEditing, setIsEditing] = useState(false);
  const { tab, showTab } = useDetailTab(WORKSPACE_TABS);
  const workspace = useQuery({
    queryKey: ['mcp-router', 'workspaces', workspaceId],
    queryFn: () => request('mcp-router', McpWorkspaceDocument, { id: workspaceId }),
  });
  const switchOn = useSaveWorkspace();
  const remove = useMutation({
    mutationFn: () => request('mcp-router', McpDeleteWorkspaceDocument, { id: workspaceId }),
    onSuccess: async () => {
      const recordKey = ['mcp-router', 'workspaces', workspaceId];
      void invalidateAfterDelete(queryClient, recordKey, [
        ['mcp-router', 'workspaces'],
        ['mcp-router', 'servers'],
      ]);
      await navigate({ to: '/mcp-router/workspaces' });
      forgetDeleted(queryClient, recordKey);
    },
  });
  const record = workspace.data?.workspace ?? undefined;
  const back = (
    <Button
      variant="outline"
      size="sm"
      iconSlot={<ArrowLeft />}
      linkSlot={<Link to="/mcp-router/workspaces" />}
      content="MCP Workspaces"
    />
  );

  if (record === undefined) {
    return (
      <PageLayout
        title="Workspace"
        backSlot={back}
        width="page"
        loading={workspace.isPending}
        contentSlot={
          <LoadState
            query={workspace}
            what="this workspace"
            record={record}
            notFoundLabel="Workspace not found"
            level={2}
          />
        }
      />
    );
  }

  const path = workspaceMcpPath(record.slug);
  const scope = { kind: SCOPE_WORKSPACE, id: record.id, slug: record.slug } as const;

  return (
    <DetailTabs
      value={tab}
      onValueChange={showTab}
      contentSlot={
        <PageLayout
          title={
            <PageTitle
              title={record.name}
              badgesSlot={record.enabled ? undefined : <Badge variant="outline">Off</Badge>}
            />
          }
          description={record.description ?? undefined}
          backSlot={back}
          width="page"
          actionSlot={
            <>
              <Button variant="outline" iconSlot={<Pencil />} onClick={() => setIsEditing(true)} content="Edit" />
              <Button
                variant="outline"
                loading={switchOn.isPending}
                onClick={() => switchOn.mutate({ ...saveInputOf(record), enabled: !record.enabled })}
                content={record.enabled ? 'Turn off' : 'Turn on'}
              />
              <ConfirmButton
                title={`Delete ${record.name}?`}
                description={`Its endpoint, ${path}, stops answering, and what its servers run with here is forgotten. The servers themselves are kept.`}
                requireText={record.slug}
                loading={remove.isPending}
                onConfirm={() => remove.mutate()}
                content="Delete"
              />
            </>
          }
          headerBarSlot={
            <DetailTabBar
              tabs={WORKSPACE_TABS}
              labels={WORKSPACE_TAB_LABELS}
              label="Workspace"
              trailingSlot={{ servers: <Badge variant="secondary">{record.members.length}</Badge> }}
            />
          }
          contentSlot={
            <>
              <DetailTabPanel
                value="servers"
                contentSlot={
                  <>
                    <PropertyList
                      contentSlot={
                        <>
                          <PropertyRow
                            label="Endpoint"
                            value={path}
                            valueClassName="font-mono"
                            hint="On mcp-router's address. Its servers' tools are <server>__<tool> there."
                            actionSlot={<CopyButton value={path} label="Copy the path" />}
                          />
                          <PropertyRow
                            label="Takes calls"
                            value={record.enabled ? 'Yes' : 'No: its endpoint answers 404'}
                          />
                        </>
                      }
                    />
                    <MembersSection workspace={record} />
                  </>
                }
              />
              <DetailTabPanel value="tools" contentSlot={<ToolsSection scope={scope} enabled />} />
              <DetailTabPanel value="resources" contentSlot={<ResourcesSection scope={scope} enabled />} />
              <DetailTabPanel value="prompts" contentSlot={<PromptsSection scope={scope} enabled />} />
              <DetailTabPanel value="activity" contentSlot={<ActivitySection scope={scope} />} />
              {isEditing ? (
                <WorkspaceDialog key={record.updatedAt} open onOpenChange={setIsEditing} workspace={record} />
              ) : null}
            </>
          }
        />
      }
    />
  );
}
