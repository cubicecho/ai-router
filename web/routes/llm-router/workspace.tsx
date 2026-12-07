import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { DeleteWorkspaceDocument, WorkspaceDocument, WorkspaceModelsDocument } from '@/__generated__/llm-router';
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
import { ModelsSection } from '@/models/models-section';
import { llmKeys, WORKSPACE_CHANGE_KEYS } from '@/models/query-keys';
import { WORKSPACE_TABS, type WorkspaceTab } from '@/models/tabs';
import { useUsageReport } from '@/models/usage-report';
import { UsageSection } from '@/models/usage-section';
import { WorkspaceDialog } from '@/models/workspace-dialog';
import { WorkspaceMembersSection } from '@/models/workspace-members-section';
import { WorkspacePoolsSection } from '@/models/workspace-pools-section';

/** What each tab is called. */
const TAB_LABELS = {
  overview: 'Overview',
  providers: 'Providers',
  pools: 'Pools',
  models: 'Models',
  usage: 'Usage',
} as const satisfies Record<WorkspaceTab, string>;

/**
 * What a workspace serves now. Asked for only once its tab is open.
 *
 * @param props - The workspace's id.
 * @returns The models section.
 */
function WorkspaceModels({ workspaceId }: { workspaceId: string }) {
  const models = useQuery({
    queryKey: llmKeys.workspaceModels(workspaceId),
    queryFn: () => request('llm-router', WorkspaceModelsDocument, { id: workspaceId }),
    retry: false,
    meta: { quiet: true },
  });
  return (
    <ModelsSection
      query={models}
      listing={models.data?.workspaceModels}
      description="What this workspace serves now from its providers, each by the id a client asks for. Its pools are asked for by their names."
      emptyTitle="It serves no providers' models. Switch one on in Providers."
    />
  );
}

/**
 * What has been called through a workspace. Asked for only once its tab is open.
 *
 * @param props - The workspace's slug, which the report names it by.
 * @returns The usage section.
 */
function WorkspaceUsage({ slug }: { slug: string }) {
  const usage = useUsageReport();
  return (
    <UsageSection
      query={usage}
      summary={usage.data?.usageReport.workspaces.find((entry) => entry.name === slug)}
      description="Calls answered through this workspace's endpoint, and the tokens the providers reported for them."
    />
  );
}

/** One workspace, in tabs: its endpoint, the providers and pools it serves, the models that gives, and its usage. */
export function WorkspaceRoute() {
  const { workspaceId } = useParams({ from: '/app/llm-router/workspaces/$workspaceId' });
  const navigate = useNavigate({ from: '/llm-router/workspaces/$workspaceId' });
  const queryClient = useQueryClient();
  const [isEditing, setIsEditing] = useState(false);
  const workspace = useQuery({
    queryKey: llmKeys.workspace(workspaceId),
    queryFn: () => request('llm-router', WorkspaceDocument, { id: workspaceId }),
  });
  const remove = useMutation({
    mutationFn: () => request('llm-router', DeleteWorkspaceDocument, { id: workspaceId }),
    onSuccess: async () => {
      void invalidateAfterDelete(queryClient, llmKeys.workspace(workspaceId), [
        ...WORKSPACE_CHANGE_KEYS,
        llmKeys.usage,
      ]);
      await navigate({ to: '/llm-router/workspaces' });
      forgetDeleted(queryClient, llmKeys.workspace(workspaceId));
    },
  });
  const record = workspace.data?.workspace ?? undefined;
  const { tab, showTab } = useDetailTab(WORKSPACE_TABS);
  const back = (
    <Button
      variant="outline"
      size="sm"
      iconSlot={<ArrowLeft />}
      linkSlot={<Link to="/llm-router/workspaces" />}
      content="Workspaces"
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

  const memberCount = record.members.filter((member) => member.enabled).length;
  return (
    <DetailTabs
      value={tab}
      onValueChange={showTab}
      contentSlot={
        <PageLayout
          title={
            <PageTitle title={record.name} badgesSlot={record.enabled ? null : <Badge variant="outline">Off</Badge>} />
          }
          description={record.description === '' || record.description === null ? undefined : record.description}
          backSlot={back}
          width="page"
          actionSlot={
            <>
              <Button variant="outline" iconSlot={<Pencil />} onClick={() => setIsEditing(true)} content="Edit" />
              <ConfirmButton
                title={`Delete ${record.name}?`}
                description="Its endpoint stops answering, and its usage counts go with it. Its providers and pools are kept."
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
              labels={TAB_LABELS}
              label="Workspace"
              trailingSlot={{
                providers: <Badge variant="secondary">{memberCount}</Badge>,
                pools: <Badge variant="secondary">{record.pools.length}</Badge>,
              }}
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
                          label="Base URL path"
                          value={record.path}
                          valueClassName="font-mono"
                          hint="Point an OpenAI client at llm-router's address followed by this path."
                          actionSlot={<CopyButton value={record.path} label="Copy path" />}
                        />
                        <PropertyRow label="Slug" value={record.slug} valueClassName="font-mono" />
                        <PropertyRow
                          label="Answers calls"
                          value={record.enabled ? 'Yes' : 'No'}
                          hint={record.enabled ? undefined : 'Its endpoint answers 404 until it is switched on.'}
                        />
                      </>
                    }
                  />
                }
              />
              <DetailTabPanel
                value="providers"
                contentSlot={<WorkspaceMembersSection workspace={record} providers={workspace.data?.providers ?? []} />}
              />
              <DetailTabPanel
                value="pools"
                contentSlot={<WorkspacePoolsSection workspace={record} pools={workspace.data?.pools ?? []} />}
              />
              <DetailTabPanel value="models" contentSlot={<WorkspaceModels workspaceId={record.id} />} />
              <DetailTabPanel value="usage" contentSlot={<WorkspaceUsage slug={record.slug} />} />
              {isEditing ? <WorkspaceDialog open onOpenChange={setIsEditing} workspace={record} /> : null}
            </>
          }
        />
      }
    />
  );
}
