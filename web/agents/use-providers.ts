import { useQuery } from '@tanstack/react-query';
import { ProvidersDocument } from '@/__generated__/agent-router';
import { request } from '@/lib/gql';
import { agentKeys } from './query-keys';

/**
 * Reads agent-router's own providers.
 *
 * @param [enabled] - Whether to read them: false while the dialog that lists them is closed.
 * @returns The query.
 */
export function useProviders(enabled = true) {
  return useQuery({
    queryKey: agentKeys.providers,
    queryFn: () => request('agent-router', ProvidersDocument),
    enabled,
  });
}
