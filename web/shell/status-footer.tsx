import { useQuery } from '@tanstack/react-query';
import { ProvidersCountDocument, ServersCountDocument, WorkersOnlineDocument } from '@/__generated__/graphql';
import type { Features } from '@/app/features';
import { MS_PER_SECOND } from '@/consts';
import { STATUS_LINE_DEFAULTS } from '@/defaults';
import { request } from '@/lib/gql';
import { MACHINES_QUERY_KEYS } from '@/machines/query-keys';
import { PROVIDERS_QUERY_KEYS } from '@/providers/query-keys';
import { SERVERS_QUERY_KEYS } from '@/servers/query-keys';
import { statusLine } from '@/shell/status-line';

/**
 * The sidebar's status line: how many providers and servers this install has and how many workers are online, each
 * read only while its part is on.
 *
 * @param props - Which parts are on.
 * @returns The line, or nothing while there is nothing to say.
 */
export function StatusFooter({ features }: { features: Features }) {
  const providers = useQuery({
    queryKey: [...PROVIDERS_QUERY_KEYS.all, 'count'],
    queryFn: () => request(ProvidersCountDocument),
    enabled: features.models,
  });
  const servers = useQuery({
    queryKey: [...SERVERS_QUERY_KEYS.all, 'count'],
    queryFn: () => request(ServersCountDocument),
    enabled: features.tools,
  });
  const workers = useQuery({
    queryKey: [...MACHINES_QUERY_KEYS.all, 'online'],
    queryFn: () => request(WorkersOnlineDocument),
    enabled: features.agents,
    // Workers have no subscription; one coming or going is only seen by asking again.
    refetchInterval: STATUS_LINE_DEFAULTS.workersPollSeconds * MS_PER_SECOND,
  });
  const line = statusLine(features, {
    providers: providers.data?.providersAggregate.count,
    servers: servers.data?.serversAggregate.count,
    workersOnline: workers.data?.workers.filter((worker) => worker.online).length,
  });
  if (line === '') {
    return null;
  }
  return (
    <p className="px-2 pb-1 text-foreground/60 text-xs" aria-live="polite">
      {line}
    </p>
  );
}
