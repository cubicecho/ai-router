import { type UseQueryResult, useQuery } from '@tanstack/react-query';
import { WorkspacesDocument, type WorkspacesQuery } from '@/__generated__/graphql';
import { request } from '@/lib/gql';
import { orderWorkspaces } from '@/workspaces/order';
import { WORKSPACES_QUERY_KEYS } from '@/workspaces/query-keys';

/** Every workspace, and the query that read them. */
export interface Workspaces {
  /** The query, for `LoadState`. */
  query: UseQueryResult<WorkspacesQuery>;
  /** The default workspace first, then the rest by name. */
  workspaces: WorkspacesQuery['workspaces'];
}

/**
 * Reads every workspace, under `WORKSPACES_QUERY_KEYS.all`, so making or deleting one updates every list of them.
 *
 * @returns The query, and its workspaces in navigation order.
 */
export function useWorkspaces(): Workspaces {
  const query = useQuery({ queryKey: WORKSPACES_QUERY_KEYS.all, queryFn: () => request(WorkspacesDocument) });
  const workspaces = orderWorkspaces(query.data?.workspaces ?? []);
  return { query, workspaces };
}
