import { type UseQueryResult, useQuery } from '@tanstack/react-query';
import { SpacesDocument, type SpacesQuery } from '@/__generated__/graphql';
import { request } from '@/lib/gql';
import { orderSpaces } from '@/spaces/order';
import { SPACES_QUERY_KEYS } from '@/spaces/query-keys';

/** Every space, and the query that read them. */
export interface Spaces {
  /** The query, for `LoadState`. */
  query: UseQueryResult<SpacesQuery>;
  /** The default space first, then the rest by name. */
  spaces: SpacesQuery['spaces'];
}

/**
 * Reads every space, under `SPACES_QUERY_KEYS.all`, so making or deleting one updates every list of them.
 *
 * @returns The query, and its spaces in navigation order.
 */
export function useSpaces(): Spaces {
  const query = useQuery({ queryKey: SPACES_QUERY_KEYS.all, queryFn: () => request(SpacesDocument) });
  const spaces = orderSpaces(query.data?.spaces ?? []);
  return { query, spaces };
}
