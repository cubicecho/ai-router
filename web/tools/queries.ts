import { useQuery } from '@tanstack/react-query';
import { McpRegistriesDocument, McpServersDocument } from '@/__generated__/mcp-router';
import { TOOLS_LIST_DEFAULTS } from '@/defaults';
import { request } from '@/lib/gql';
import { mcpKeys } from './query-keys';

/**
 * Reads every server with its live state, as a page or a picker lists them.
 *
 * @param [enabled] - Whether to ask yet: a dialog's picker asks once it opens.
 * @returns The query.
 */
export function useServerList(enabled = true) {
  return useQuery({
    queryKey: mcpKeys.serverList,
    queryFn: () => request('mcp-router', McpServersDocument, { limit: TOOLS_LIST_DEFAULTS.serverLimit }),
    enabled,
  });
}

/**
 * Reads the registries servers are installed from.
 *
 * @param [enabled] - Whether to ask yet: a dialog's picker asks once it opens.
 * @returns The query.
 */
export function useRegistries(enabled = true) {
  return useQuery({
    queryKey: mcpKeys.registries,
    queryFn: () => request('mcp-router', McpRegistriesDocument),
    enabled,
  });
}
