import { QueryClient, type QueryKey, QueryObserver } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetDeleted, invalidateAfterDelete } from '../../web/lib/deleted-record.ts';

// A deleted record's page is still open, and so its query still on screen, when the delete succeeds.

const LIST_KEY = ['agent-router', 'agents'];
const RECORD_KEY = ['agent-router', 'agents', 'a1'];
const RECORD_PART_KEY = ['agent-router', 'agents', 'a1', 'runs'];
const OTHER_RECORD_KEY = ['agent-router', 'agents', 'a2'];

const clients: QueryClient[] = [];

afterEach(() => {
  for (const client of clients.splice(0)) {
    client.clear();
  }
});

/**
 * Builds a query client with one query on screen per key, each counting how often it is asked for.
 *
 * @param keys - The queries to put on screen.
 * @returns The client, each query's counter by key, and a function that takes one query off screen.
 */
async function onScreen(keys: QueryKey[]) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
  clients.push(queryClient);
  const fetches = new Map(keys.map((key) => [JSON.stringify(key), vi.fn(async () => 'answer')]));
  const unsubscribes = new Map<string, () => void>();
  for (const key of keys) {
    const id = JSON.stringify(key);
    const observer = new QueryObserver(queryClient, { queryKey: key, queryFn: fetches.get(id) });
    unsubscribes.set(
      id,
      observer.subscribe(() => {}),
    );
    await queryClient.fetchQuery({ queryKey: key });
  }
  const timesAsked = (key: QueryKey) => fetches.get(JSON.stringify(key))?.mock.calls.length;
  const close = (key: QueryKey) => unsubscribes.get(JSON.stringify(key))?.();
  return { queryClient, timesAsked, close };
}

describe('invalidateAfterDelete', () => {
  it('asks for the stale lists again', async () => {
    const { queryClient, timesAsked } = await onScreen([LIST_KEY, RECORD_KEY]);
    const before = timesAsked(LIST_KEY) ?? 0;

    await invalidateAfterDelete(queryClient, RECORD_KEY, [LIST_KEY]);

    expect(timesAsked(LIST_KEY)).toBe(before + 1);
  });

  it('leaves the deleted record and every key under it alone', async () => {
    const { queryClient, timesAsked } = await onScreen([LIST_KEY, RECORD_KEY, RECORD_PART_KEY]);
    const record = timesAsked(RECORD_KEY);
    const part = timesAsked(RECORD_PART_KEY);

    await invalidateAfterDelete(queryClient, RECORD_KEY, [LIST_KEY]);

    expect(timesAsked(RECORD_KEY)).toBe(record);
    expect(timesAsked(RECORD_PART_KEY)).toBe(part);
  });

  it('still asks for other records under the same list', async () => {
    const { queryClient, timesAsked } = await onScreen([LIST_KEY, RECORD_KEY, OTHER_RECORD_KEY]);
    const before = timesAsked(OTHER_RECORD_KEY) ?? 0;

    await invalidateAfterDelete(queryClient, RECORD_KEY, [LIST_KEY]);

    expect(timesAsked(OTHER_RECORD_KEY)).toBe(before + 1);
  });
});

describe('forgetDeleted', () => {
  it('drops the record once its page has closed', async () => {
    const { queryClient, close } = await onScreen([RECORD_KEY, RECORD_PART_KEY]);
    close(RECORD_KEY);
    close(RECORD_PART_KEY);

    forgetDeleted(queryClient, RECORD_KEY);

    expect(queryClient.getQueryData(RECORD_KEY)).toBeUndefined();
    expect(queryClient.getQueryData(RECORD_PART_KEY)).toBeUndefined();
  });

  it('keeps the record while its page is still on screen', async () => {
    const { queryClient } = await onScreen([RECORD_KEY]);

    forgetDeleted(queryClient, RECORD_KEY);

    expect(queryClient.getQueryData(RECORD_KEY)).toBe('answer');
  });
});
