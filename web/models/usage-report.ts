import { useQuery } from '@tanstack/react-query';
import { UsageReportDocument } from '@/__generated__/llm-router';
import { request } from '@/lib/gql';
import { llmKeys } from './query-keys';

/** How often usage is read again while it is shown. */
const USAGE_REFRESH_MS = 30_000;

/**
 * Reads every provider's and workspace's counts, and keeps them polled.
 *
 * @returns The query: `data.usageReport` holds the providers that have been called, and the workspaces called through.
 */
export function useUsageReport() {
  return useQuery({
    queryKey: llmKeys.usage,
    queryFn: () => request('llm-router', UsageReportDocument),
    refetchInterval: USAGE_REFRESH_MS,
  });
}
