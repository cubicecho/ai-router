import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  McpSaveWorkspaceDocument,
  type McpWorkspaceFieldsFragment,
  type McpWorkspaceMemberFieldsFragment,
  type SaveWorkspaceInput,
  type SaveWorkspaceMemberInput,
} from '@/__generated__/mcp-router';
import { request } from '@/lib/gql';
import { stringRecordOf, stringsOf } from '@/lib/json';
import { type KeyValueRow, rowsToRecord } from '@/lib/key-value';
import { argsFromLines, type ServerTransport, STDIO } from './shapes';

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
 * One server's place in the workspace while editing: whether it is in, and its overrides as typed. A list of these
 * rather than a record by id, so the form's paths stay plain.
 */
export interface MemberDraft {
  serverId: string;
  included: boolean;
  /** The member's own switch, set on the workspace's page; carried through untouched. */
  enabled: boolean;
  env: KeyValueRow[];
  args: string;
  url: string;
  headers: KeyValueRow[];
}

/**
 * Builds the members to save from the drafts: only the overrides each server's transport takes, and none that are
 * empty or the same as the server's own.
 *
 * @param drafts - The drafts.
 * @param transports - How each listed server is reached, by server id; empty while the servers are not loaded.
 * @param stored - The workspace's members as last read; none for a new workspace.
 * @returns One member per included draft.
 *
 * @remarks
 * A draft whose server is not in `transports` cannot be rebuilt, so its member is sent as stored, unchanged.
 */
export function membersOf(
  drafts: readonly MemberDraft[],
  transports: ReadonlyMap<string, ServerTransport>,
  stored: readonly McpWorkspaceMemberFieldsFragment[],
): SaveWorkspaceMemberInput[] {
  return drafts.flatMap((draft) => {
    if (!draft.included) {
      return [];
    }
    const transport = transports.get(draft.serverId);
    if (transport === undefined) {
      const member = stored.find((candidate) => candidate.serverId === draft.serverId);
      return member === undefined ? [] : [memberInputOf(member)];
    }
    const base = { serverId: draft.serverId, enabled: draft.enabled };
    if (transport.type === STDIO) {
      const env = rowsToRecord(draft.env);
      const args = argsFromLines(draft.args);
      return [{ ...base, ...(Object.keys(env).length > 0 ? { env } : {}), ...(args.length > 0 ? { args } : {}) }];
    }
    const headers = rowsToRecord(draft.headers);
    const url = draft.url.trim();
    const isOwnUrl = url !== '' && url !== transport.url;
    return [{ ...base, ...(Object.keys(headers).length > 0 ? { headers } : {}), ...(isOwnUrl ? { url } : {}) }];
  });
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
