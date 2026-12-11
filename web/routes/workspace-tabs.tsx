import { WorkspaceUsageCard } from '@/usage/workspace-usage-card';
import { ConnectCard } from '@/workspaces/settings/connect-card';
import { DeleteWorkspaceCard } from '@/workspaces/settings/delete-workspace-card';
import { GeneralCard } from '@/workspaces/settings/general-card';
import { RunnersCard } from '@/workspaces/settings/runners-card';
import { ServersCard } from '@/workspaces/settings/servers-card';
import { useLoadedWorkspace } from '@/workspaces/settings/use-workspace-settings';
import { WorkersCard } from '@/workspaces/settings/workers-card';

// A workspace page's tabs, one card each, shown once the page read the workspace.

/** Connect: how apps reach the workspace's parts, with snippets to paste. */
export function WorkspaceConnectTab() {
  const { workspace } = useLoadedWorkspace();
  return <ConnectCard slug={workspace.slug} runners={workspace.runners} />;
}

/** Models: the harness and model pairs its tasks run on, its runners. */
export function WorkspaceModelsTab() {
  const { workspace, providers, pools, machines } = useLoadedWorkspace();
  return <RunnersCard workspace={workspace} providers={providers} pools={pools} machines={machines} />;
}

/** MCP servers: whose tools it offers. */
export function WorkspaceMcpServersTab() {
  const { workspace, servers } = useLoadedWorkspace();
  return <ServersCard workspace={workspace} servers={servers} />;
}

/** Workers: which of them run its tasks. */
export function WorkspaceWorkersTab() {
  const { workspace, machines } = useLoadedWorkspace();
  return <WorkersCard workspace={workspace} machines={machines} />;
}

/** General: its name, what its runs' model calls used, and deleting it. */
export function WorkspaceGeneralTab() {
  const { workspace } = useLoadedWorkspace();
  return (
    <div className="flex flex-col gap-6">
      {/* Keyed by what it edits, so a save that changed it starts the form from the new value. */}
      <GeneralCard key={workspace.name} workspace={workspace} />
      <WorkspaceUsageCard workspaceId={workspace.id} />
      <DeleteWorkspaceCard workspace={workspace} />
    </div>
  );
}
