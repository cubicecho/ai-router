import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  McpSaveWorkspaceDocument,
  type McpWorkspaceFieldsFragment,
  type McpWorkspaceMemberFieldsFragment,
  type SaveWorkspaceInput,
  type SaveWorkspaceMemberInput,
} from '@/__generated__/mcp-router';
import { request } from '@/lib/gql';
import { stringRecordOf, stringsOf } from './shapes';

// `saveWorkspace` replaces a workspace with its whole member list, so every change (a member switched off, a rename)
// sends every member again with its overrides as they are.

/**
 * Writes a stored member back as `saveWorkspace` takes it, overrides and all.
 *
 * @param member - The member, as read.
 * @returns It, leaving out each override it doesn't have.
 */
export function memberInputOf(member: McpWorkspaceMemberFieldsFragment): SaveWorkspaceMemberInput {
  return {
    serverId: member.serverId,
    enabled: member.enabled,
    ...(member.env === null ? {} : { env: stringRecordOf(member.env) }),
    ...(member.args === null ? {} : { args: stringsOf(member.args) }),
    ...(member.headers === null ? {} : { headers: stringRecordOf(member.headers) }),
    ...(member.url === null ? {} : { url: member.url }),
  };
}

/**
 * Writes a stored workspace back as `saveWorkspace` takes it, to replace it unchanged but for what the caller
 * spreads over it.
 *
 * @param workspace - The workspace, as read.
 * @returns Its whole input, keeping its slug.
 */
export function saveInputOf(workspace: McpWorkspaceFieldsFragment): SaveWorkspaceInput {
  return {
    id: workspace.id,
    name: workspace.name,
    slug: workspace.slug,
    description: workspace.description,
    enabled: workspace.enabled,
    members: workspace.members.map(memberInputOf),
  };
}

/**
 * Saves a workspace, refreshing the workspaces and the servers, whose pages list the workspaces they are in.
 *
 * @param onSaved - Called with the saved workspace.
 * @returns The mutation.
 */
export function useSaveWorkspace(onSaved?: (workspace: McpWorkspaceFieldsFragment) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: SaveWorkspaceInput) =>
      (await request('mcp-router', McpSaveWorkspaceDocument, { input })).saveWorkspace,
    onSuccess: (workspace) => {
      void queryClient.invalidateQueries({ queryKey: ['mcp-router', 'workspaces'] });
      void queryClient.invalidateQueries({ queryKey: ['mcp-router', 'servers'] });
      onSaved?.(workspace);
    },
  });
}
