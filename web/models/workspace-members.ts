import { useMutation } from '@tanstack/react-query';
import {
  type MemberInput,
  SetWorkspaceMembersDocument,
  type WorkspaceFieldsFragment,
} from '@/__generated__/llm-router';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { WORKSPACE_CHANGE_KEYS } from './query-keys';

/** One member of a workspace, as the UI changes it. */
export interface MemberChange {
  providerId: string;
  enabled: boolean;
  /** The provider's model ids the workspace serves; null serves every one it lists. */
  models: readonly string[] | null;
}

/**
 * A workspace's members as `setWorkspaceMembers` takes them, with one changed or added.
 *
 * @param workspace - The workspace's members as they stand.
 * @param change - The member to set.
 * @returns Every other member as it stands, then the changed or added one last. The order means nothing to
 * llm-router, so a member that changes moves to the end.
 */
export function membersWith(workspace: Pick<WorkspaceFieldsFragment, 'members'>, change: MemberChange): MemberInput[] {
  const toInput = ({ providerId, enabled, models }: MemberChange): MemberInput =>
    models === null ? { providerId, enabled } : { providerId, enabled, models: [...models] };
  const others = workspace.members
    .filter((member) => member.providerId !== change.providerId)
    .map((member) =>
      toInput({
        providerId: member.providerId,
        enabled: member.enabled,
        models: member.models === null ? null : member.models.filter((model): model is string => model !== null),
      }),
    );
  return [...others, toInput(change)];
}

/**
 * Replaces a workspace's members.
 *
 * @param workspaceId - The workspace.
 * @returns The mutation: it takes every member, and invalidates the workspaces and their models.
 */
export function useSetWorkspaceMembers(workspaceId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (members: MemberInput[]) =>
      request('llm-router', SetWorkspaceMembersDocument, { workspaceId, members }),
    onSuccess: () => invalidate(...WORKSPACE_CHANGE_KEYS),
  });
}
