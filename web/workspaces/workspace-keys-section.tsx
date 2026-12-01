import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CreateWorkspaceKeyDocument,
  type KeyFieldsFragment,
  RevokeWorkspaceKeyDocument,
} from '@/__generated__/graphql';
import { KeysCard } from '@/keys/keys-card';
import { formatDate } from '@/lib/format';
import { request } from '@/lib/gql';

/** What the section is given. */
export interface WorkspaceKeysSectionProps {
  workspaceId: string;
  /** The workspace's keys, newest first, as its own query answered. */
  keys: readonly KeyFieldsFragment[];
}

/**
 * Says when a key was made, and by whom.
 *
 * @param key - The key.
 * @returns Such as "Made 18/11/2026 by Ben".
 */
function madeOf(key: KeyFieldsFragment): string {
  const by = key.creator?.name ?? key.creator?.email;
  return by === undefined ? `Made ${formatDate(key.createdAt)}` : `Made ${formatDate(key.createdAt)} by ${by}`;
}

/** The keys a workspace's apps call with: one per app or device, each revoked on its own. Untitled: its tab names it. */
export function WorkspaceKeysSection({ workspaceId, keys }: WorkspaceKeysSectionProps) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['workspaces'] });
  const revoke = useMutation({
    mutationFn: (id: string) => request(RevokeWorkspaceKeyDocument, { id }),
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
          const { createWorkspaceKey } = await request(CreateWorkspaceKeyDocument, { workspaceId, ...key });
          void refresh();
          return createWorkspaceKey.secret;
        },
      }}
    />
  );
}
