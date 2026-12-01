import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CreateUserKeyDocument,
  RevokeUserKeyDocument,
  type UserKeyFieldsFragment,
  UserKeysDocument,
} from '@/__generated__/graphql';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { KeysCard } from '@/keys/keys-card';
import { formatDate, joinStats } from '@/lib/format';
import { request } from '@/lib/gql';

/**
 * Says when a key was made and last used.
 *
 * @param key - The key.
 * @returns Such as "Made 18/11/2026 · Never used".
 */
function historyOf({ createdAt, lastUsedAt }: UserKeyFieldsFragment): string | undefined {
  return joinStats(
    `Made ${formatDate(createdAt)}`,
    lastUsedAt === null ? 'Never used' : `Last used ${formatDate(lastUsedAt)}`,
  );
}

/** The signed-in person's own API keys. */
export function ApiKeysRoute() {
  const queryClient = useQueryClient();
  const keys = useQuery({ queryKey: ['userKeys'], queryFn: () => request(UserKeysDocument) });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['userKeys'] });
  const revoke = useMutation({
    mutationFn: (id: string) => request(RevokeUserKeyDocument, { id }),
    onSuccess: refresh,
  });
  const rows = keys.data?.userKeys;

  return (
    <PageLayout
      width="page"
      title="API keys"
      description="For your own tools and scripts to call the admin API as you. Apps that run agents use a workspace's key instead."
      contentSlot={
        rows === undefined ? (
          <LoadState query={keys} what="your API keys" record={rows} notFoundLabel="No keys" level={2} />
        ) : (
          <KeysCard
            description="Each key does what you may, admin rights included. It can't make or revoke keys, reach your sessions or change how people sign in."
            emptyTitle="No keys yet. Make one for each tool, so each can be revoked on its own."
            revokeDescription="A tool using this key is refused from its next request."
            keys={rows.map((key) => ({ ...key, description: historyOf(key) ?? '' }))}
            onRevoke={(id) => revoke.mutate(id)}
            dialog={{
              description:
                'One key for each tool, so each can be revoked on its own. Anyone who has it can act as you.',
              nameDescription: 'What will use it, such as laptop or codegen.',
              sender: 'Tools',
              createKey: async (key) => {
                const { createUserKey } = await request(CreateUserKeyDocument, { ...key });
                void refresh();
                return createUserKey.secret;
              },
            }}
          />
        )
      }
    />
  );
}
