import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { DeleteWorkspaceDocument, type WorkspacesQuery } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { DEFAULT_WORKSPACE } from '@/consts';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { SettingsTabLayout } from '@/shell/settings-tab-layout';
import { NewWorkspaceButton } from '@/workspaces/new-workspace';
import { WORKSPACES_QUERY_KEYS } from '@/workspaces/query-keys';
import { useWorkspaces } from '@/workspaces/use-workspaces';

/** One workspace in the list. */
type WorkspaceRowWorkspace = WorkspacesQuery['workspaces'][number];

/** What a workspace's row is given. */
interface WorkspaceRowProps {
  workspace: WorkspaceRowWorkspace;
}

/**
 * A workspace, opening onto its page, with a Delete that wants its slug typed. The default workspace has none: the app
 * opens on it.
 *
 * @param props - The workspace.
 * @returns The row.
 */
function WorkspaceRow({ workspace }: WorkspaceRowProps) {
  const invalidate = useInvalidate();
  const remove = useMutation({
    mutationFn: () => request(DeleteWorkspaceDocument, { id: workspace.id }),
    meta: { success: 'Deleted' },
    onSuccess: () => invalidate(WORKSPACES_QUERY_KEYS.all),
  });
  const isDefault = workspace.slug === DEFAULT_WORKSPACE;
  return (
    <ListItem
      title={workspace.name}
      description={`/mcp/w/${workspace.slug}`}
      linkSlot={<Link to="/workspaces/$slug" params={{ slug: workspace.slug }} />}
      actionSlot={
        isDefault ? undefined : (
          <ConfirmButton
            title={`Delete ${workspace.name}?`}
            description="Its tasks, their runs, its runners and its lists go with it, and apps calling its URLs get 404. It cannot be undone."
            requireText={workspace.slug}
            loading={remove.isPending}
            onConfirm={() => remove.mutate()}
            size="sm"
            content="Delete"
          />
        )
      }
    />
  );
}

/** The Workspaces tab: every workspace, with New workspace and a Delete on each. */
export function WorkspacesRoute() {
  const { query, workspaces } = useWorkspaces();
  return (
    <SettingsTabLayout
      description="Each offers agents: its models, with the tools of its MCP servers."
      actionSlot={<NewWorkspaceButton />}
      contentSlot={
        <>
          <LoadState query={query} what="the workspaces" count={workspaces.length} />
          {workspaces.length > 0 ? (
            <CardLayout
              level={2}
              title="All workspaces"
              contentSlot={
                <List
                  label="Workspaces"
                  contentSlot={workspaces.map((workspace) => <WorkspaceRow key={workspace.id} workspace={workspace} />)}
                />
              }
            />
          ) : null}
        </>
      }
    />
  );
}
