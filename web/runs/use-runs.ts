import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { type RunFilters, RunsDocument } from '@/__generated__/agent-router';
import { agentKeys } from '@/agents/query-keys';
import { RUNS_LIST_DEFAULTS } from '@/defaults';
import { request } from '@/lib/gql';
import { isOpen } from './shapes';

/** How often a list with a running run in it is read again, so its row ends without a reload. */
const LIVE_REFETCH_MS = 2000;
/** How often a running run's duration ticks. */
const TICK_MS = 1000;

/** Which runs to read, and which page of them. */
export interface RunsPage {
  where: RunFilters;
  limit: number;
  offset: number;
  /** Whether to read it: false while its tab is closed. */
  enabled?: boolean | undefined;
}

/**
 * Reads a page of runs, newest first, and reads it again every couple of seconds while any run on it is running.
 *
 * @param page - The filters and the page, and whether to read it.
 * @returns The query.
 */
export function useRuns({ where, limit, offset, enabled = true }: RunsPage) {
  return useQuery({
    queryKey: agentKeys.runPage(where, limit, offset),
    enabled,
    queryFn: () => request('agent-router', RunsDocument, { where, limit, offset }),
    refetchInterval: (query) => (query.state.data?.runs.some((run) => isOpen(run.status)) ? LIVE_REFETCH_MS : false),
    placeholderData: (previous) => previous,
  });
}

/**
 * Counts the runs that match, for a tab's count. It reads the same first page a Runs tab draws (`RecentRunsSection`
 * with `limit={RUNS_LIST_DEFAULTS.perPage}`), so the tab and its count share one request.
 *
 * @param where - Which runs.
 * @param [enabled] - Whether to read it: false until the page knows which runs.
 * @returns How many match, or `undefined` until it is known.
 */
export function useRunCount(where: RunFilters, enabled = true): number | undefined {
  return useRuns({ where, limit: RUNS_LIST_DEFAULTS.perPage, offset: 0, enabled }).data?.runsAggregate.count;
}

/**
 * The time, read when the component mounts and every second after while it ticks.
 *
 * @param isTicking - Whether it keeps up: something shown is running, or an age is shown.
 * @returns Epoch milliseconds.
 */
export function useNow(isTicking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (!isTicking) {
      return;
    }
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, [isTicking]);
  return now;
}
