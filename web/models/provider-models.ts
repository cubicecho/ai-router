import { useQuery } from '@tanstack/react-query';
import { ProviderModelsDocument } from '@/__generated__/llm-router';
import { request } from '@/lib/gql';
import { llmKeys } from './query-keys';

/** The query options a model listing shares: it asks the provider itself, so it is never retried. */
const LISTING = { retry: false, meta: { quiet: true } } as const;

/**
 * Lists a provider's models as it lists them now.
 *
 * @param providerId - The provider; undefined holds the request back.
 * @param refresh - Read when the request is sent: true skips the router's short cache.
 * @returns The query: `data.providerModels` holds the models, or the provider under `skipped`.
 */
export function useProviderModels(providerId: string | undefined, refresh: () => boolean = () => false) {
  return useQuery({
    ...LISTING,
    queryKey: llmKeys.providerModels(providerId ?? ''),
    queryFn: () => request('llm-router', ProviderModelsDocument, { id: providerId ?? '', refresh: refresh() }),
    enabled: providerId !== undefined,
  });
}
