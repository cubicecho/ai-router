import { useQuery } from '@tanstack/react-query';
import { TestProviderDocument } from '@/__generated__/graphql';
import { request } from '@/lib/gql';
import { PROVIDERS_QUERY_KEYS } from '@/providers/query-keys';

/**
 * What a provider answers when asked for its models. A test calls the provider, so it runs only when asked: on
 * `enabled`, or on `refetch`.
 *
 * @param id - The provider's id, or null for none.
 * @param enabled - Whether to ask as soon as there is an id.
 * @returns The query.
 */
export function useProviderTest(id: string | null, enabled = false) {
  return useQuery({
    queryKey: PROVIDERS_QUERY_KEYS.test(id ?? ''),
    queryFn: async ({ signal }) => (await request(TestProviderDocument, { id: id ?? '' }, signal)).testProvider,
    enabled: enabled && id !== null,
    staleTime: Number.POSITIVE_INFINITY,
  });
}
