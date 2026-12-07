import { partialMatchKey, type QueryClient, type QueryKey } from '@tanstack/react-query';

/**
 * Marks stale what a record's delete changed, leaving the record's own queries alone.
 *
 * @param queryClient - The app's query client.
 * @param recordKey - The deleted record's key; it and every key under it are not asked for again.
 * @param staleKeys - The keys the delete made stale, each with everything under it.
 * @returns Settles once the stale queries on screen have been asked for again.
 *
 * @remarks
 * The record's page is still open when its delete succeeds, so asking for the record again would show "not found"
 * before the page is left.
 */
export async function invalidateAfterDelete(
  queryClient: QueryClient,
  recordKey: QueryKey,
  staleKeys: readonly QueryKey[],
): Promise<void> {
  await Promise.all(
    staleKeys.map((queryKey) =>
      queryClient.invalidateQueries({ queryKey, predicate: (query) => !partialMatchKey(query.queryKey, recordKey) }),
    ),
  );
}

/**
 * Drops a deleted record's cached answers once its page has closed, so a return to its address asks again.
 *
 * @param queryClient - The app's query client.
 * @param recordKey - The deleted record's key; it and every key under it go, unless still on screen.
 */
export function forgetDeleted(queryClient: QueryClient, recordKey: QueryKey): void {
  queryClient.removeQueries({ queryKey: recordKey, type: 'inactive' });
}
