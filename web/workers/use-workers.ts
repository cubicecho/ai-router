import { useQuery } from '@tanstack/react-query';
import { WorkersDocument } from '@/__generated__/agent-router';
import { agentKeys } from '@/agents/query-keys';
import { request } from '@/lib/gql';

/**
 * Reads every worker.
 *
 * @param [enabled] - Whether to read them: false while the dialog that lists them is closed.
 * @returns The query.
 */
export function useWorkers(enabled = true) {
  return useQuery({
    queryKey: agentKeys.workers,
    queryFn: () => request('agent-router', WorkersDocument),
    enabled,
  });
}
