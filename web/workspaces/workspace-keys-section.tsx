import { useMutation } from '@tanstack/react-query';
import {
  CreateWorkspaceKeyDocument,
  type KeyFieldsFragment,
  RevokeWorkspaceKeyDocument,
} from '@/__generated__/agent-router';
import { agentKeys } from '@/agents/query-keys';
import { KeysCard } from '@/keys/keys-card';
import { formatDate } from '@/lib/format';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';

/** What the section is given. */
export interface WorkspaceKeysSectionProps {
  workspaceId: string;
  /** The workspace's keys, newest first, as its own query answered. */
  keys: readonly KeyFieldsFragment[];
}

/**
 * Says when a key was made.
 *
 * @param key - The key.
 * @returns Such as "Made 18/11/2026".
 */
function madeOf(key: KeyFieldsFragment): string {
  return `Made ${formatDate(key.createdAt)}`;
}

/** The keys a workspace's apps call with: one per app or device, each revoked on its own. Untitled: its tab names it. */
export function WorkspaceKeysSection({ workspaceId, keys }: WorkspaceKeysSectionProps) {
  const invalidate = useInvalidate();
  const refresh = () => invalidate(agentKeys.workspaces);
  const revoke = useMutation({
    mutationFn: (id: string) => request('agent-router', RevokeWorkspaceKeyDocument, { id }),
    onSuccess: refresh,
  });

  return (
    <KeysCard
      description="Each app sends one with every request. A key sees this workspace and nothing else."
      emptyTitle="No keys yet. Make one for each app or device, so each can be revoked on its own."
      revokeDescription="An app using this key is refused from its next request."
      keys={keys.map((key) => ({ ...key, description: madeOf(key) }))}
      onRevoke={(id) => revoke.mutate(id)}
      dialog={{
        description: 'One key for each app or device, so each can be revoked on its own.',
        nameDescription: 'What the app is, such as phone or desktop.',
        sender: 'Apps',
        createKey: async (key) => {
          const { createWorkspaceKey } = await request('agent-router', CreateWorkspaceKeyDocument, {
            workspaceId,
            ...key,
          });
          void refresh();
          return createWorkspaceKey.secret;
        },
      }}
    />
  );
}
