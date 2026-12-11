import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { WorkspaceSettingsDocument } from '@/__generated__/graphql';
import { request } from '@/lib/gql';
import { WORKSPACES_QUERY_KEYS } from '@/workspaces/query-keys';
import type { SettingsChoices, SettingsWorkspace } from '@/workspaces/settings/types';

/**
 * Reads the workspace a page is on, with what its settings pick from. The page and each of its tabs read it, and
 * share one request.
 *
 * @returns The query.
 */
export function useWorkspaceSettings() {
  const { slug } = useParams({ from: '/app/workspaces/$slug' });
  return useQuery({
    queryKey: [...WORKSPACES_QUERY_KEYS.bySlug(slug), 'settings'],
    queryFn: () => request(WorkspaceSettingsDocument, { slug }),
  });
}

/**
 * The workspace a tab is on, once the page read it: the page shows a tab only then.
 *
 * @returns The workspace, and what its settings pick from.
 * @throws When called before the page read the workspace.
 */
export function useLoadedWorkspace(): { workspace: SettingsWorkspace } & SettingsChoices {
  const { data } = useWorkspaceSettings();
  const workspace = data?.workspace;
  if (data === undefined || workspace == null) {
    throw new Error('A workspace tab was shown before its workspace was read.');
  }
  return { workspace, providers: data.providers, pools: data.pools, servers: data.servers, machines: data.machines };
}
