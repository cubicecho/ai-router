import { useQuery } from '@tanstack/react-query';
import { UsageReportDocument } from '@/__generated__/graphql';
import { USAGE_CARD_DEFAULTS } from '@/defaults';
import { request } from '@/lib/gql';
import { USAGE_QUERY_KEYS } from '@/usage/query-keys';

/**
 * Reads what `/v1` answered over the last `USAGE_CARD_DEFAULTS.days` days, for the usage cards.
 *
 * @returns The query.
 */
export function useUsageReport() {
  return useQuery({
    queryKey: USAGE_QUERY_KEYS.report,
    queryFn: ({ signal }) => request(UsageReportDocument, { days: USAGE_CARD_DEFAULTS.days }, signal),
  });
}
