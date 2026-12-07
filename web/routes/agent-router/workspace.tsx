import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { DeleteWorkspaceDocument, WorkspaceDocument } from '@/__generated__/agent-router';
import { WORKSPACE_CHOICES_KEY } from '@/agents/query-keys';
import { WorkspaceAgentsSection } from '@/agents/workspace-agents-section';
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
import { RUNS_LIST_DEFAULTS } from '@/defaults';
import { forgetDeleted, invalidateAfterDelete } from '@/lib/deleted-record';
import { formatDate } from '@/lib/format';
import { request } from '@/lib/gql';
import { RecentRunsSection } from '@/runs/recent-runs-section';
import { workerNamesOf } from '@/workers/shapes';
import { WORKSPACE_TABS, type WorkspaceTab } from '@/workspaces/tabs';
import { WorkspaceDialog } from '@/workspaces/workspace-dialog';
import { WorkspaceKeysSection } from '@/workspaces/workspace-keys-section';
import { WorkspaceWorkersDialog } from '@/workspaces/workspace-workers-dialog';

/** What each tab is called. */
const TAB_LABELS = {
  overview: 'Overview',
  agents: 'Agents',
  keys: 'Keys',
  runs: 'Runs',
} as const satisfies Record<WorkspaceTab, string>;

/** The tabs whose label is followed by how many rows they hold. */
type CountedTab = Exclude<WorkspaceTab, 'overview'>;

/** One workspace, in tabs: what it is and where it runs, the agents its apps may run, the keys they call with, and the runs they started. */
export function WorkspaceRoute() {
  const { workspaceId } = useParams({ from: '/app/agent-router/workspaces/$workspaceId' });
  const navigate = useNavigate({ from: '/agent-router/workspaces/$workspaceId' });
  const queryClient = useQueryClient();
  const [isEditing, setIsEditing] = useState(false);
  const [isPickingWorkers, setIsPickingWorkers] = useState(false);
  const { tab, showTab } = useDetailTab(WORKSPACE_TABS);
  const workspace = useQuery({
    queryKey: ['agent-router', 'workspaces', workspaceId],
    queryFn: () => request('agent-router', WorkspaceDocument, { id: workspaceId }),
  });
  const remove = useMutation({
    mutationFn: () => request('agent-router', DeleteWorkspaceDocument, { id: workspaceId }),
    onSuccess: async () => {
      const recordKey = ['agent-router', 'workspaces', workspaceId];
      // The agents list counts each agent's workspaces, and the workers list who is pinned to each worker.
      void invalidateAfterDelete(queryClient, recordKey, [
        ['agent-router', 'workspaces'],
        ['agent-router', 'agents'],
        ['agent-router', 'workers'],
        WORKSPACE_CHOICES_KEY,
      ]);
      await navigate({ to: '/agent-router/workspaces' });
      forgetDeleted(queryClient, recordKey);
    },
  });
  const record = workspace.data?.workspace ?? undefined;
  const back = (
    <Button
      variant="outline"
      size="sm"
      iconSlot={<ArrowLeft />}
      linkSlot={<Link to="/agent-router/workspaces" />}
      content="Workspaces"
    />
  );

  if (record === undefined) {
    return (
      <PageLayout
        width="page"
        title="Workspace"
        backSlot={back}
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

  const workers = record.workers.flatMap((row) => row.worker ?? []);
  const counts = {
    agents: record.agentsAggregate.count,
    keys: record.keys.length,
    runs: record.runsAggregate.count,
  } satisfies Record<CountedTab, number>;

  return (
    <DetailTabs
      value={tab}
      onValueChange={showTab}
      contentSlot={
        <PageLayout
          width="page"
          title={
            <PageTitle
              title={record.name}
              badgesSlot={counts.keys === 0 ? <Badge variant="warning-soft">No keys</Badge> : null}
            />
          }
          description={record.description === '' ? undefined : record.description}
          backSlot={back}
          actionSlot={
            <>
              <Button variant="outline" iconSlot={<Pencil />} onClick={() => setIsEditing(true)} content="Edit" />
              <ConfirmButton
                title={`Delete ${record.name}?`}
                description="Its keys stop working at once, and every app using them is refused."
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
              label={`${record.name}'s sections`}
              trailingSlot={{
                agents: <Badge variant="secondary">{counts.agents}</Badge>,
                keys: <Badge variant="secondary">{counts.keys}</Badge>,
                runs: <Badge variant="secondary">{counts.runs}</Badge>,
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
                          label="Slug"
                          value={record.slug}
                          valueClassName="font-mono"
                          actionSlot={<CopyButton value={record.slug} label="Copy slug" />}
                        />
                        <PropertyRow
                          label="Runs on"
                          value={workerNamesOf(workers)}
                          valueClassName={workers.length === 0 ? undefined : 'font-mono'}
                          hint={
                            workers.length === 0
                              ? 'Pinned to no worker, so a run goes to the least busy worker that offers its model.'
                              : 'Pinned to these, in order: a run goes to one that offers its model, the earlier ones first when they are as busy.'
                          }
                          actionSlot={
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setIsPickingWorkers(true)}
                              content="Change workers"
                            />
                          }
                        />
                        <PropertyRow label="Created" value={formatDate(record.createdAt)} />
                      </>
                    }
                  />
                }
              />
              <DetailTabPanel value="agents" contentSlot={<WorkspaceAgentsSection workspaceId={record.id} />} />
              <DetailTabPanel
                value="keys"
                contentSlot={<WorkspaceKeysSection workspaceId={record.id} keys={record.keys} />}
              />
              <DetailTabPanel
                value="runs"
                contentSlot={
                  <RecentRunsSection
                    where={{ workspaceId: { eq: record.id } }}
                    search={{ workspace: record.id }}
                    hide="workspace"
                    limit={RUNS_LIST_DEFAULTS.perPage}
                  />
                }
              />
              <WorkspaceDialog open={isEditing} onOpenChange={setIsEditing} workspace={record} />
              <WorkspaceWorkersDialog
                open={isPickingWorkers}
                onOpenChange={setIsPickingWorkers}
                workspaceId={record.id}
                workspaceName={record.name}
                workerIds={workers.map((worker) => worker.id)}
              />
            </>
          }
        />
      }
    />
  );
}
