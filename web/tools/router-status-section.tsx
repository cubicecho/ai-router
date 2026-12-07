import { useQuery } from '@tanstack/react-query';
import { McpRouterStatusDocument } from '@/__generated__/mcp-router';
import { CardLayout } from '@/components/card-layout';
import { LoadState } from '@/components/load-state';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { formatDuration } from '@/lib/format';
import { request } from '@/lib/gql';
import { mcpKeys } from './query-keys';
import { AGGREGATE_MCP_PATH, describeTimeout } from './shapes';

/**
 * mcp-router itself: its version, how long it has run, how many servers it runs, and whether its endpoints and the
 * network discovery are open. Read-only: its settings are changed signed in to mcp-router itself.
 */
export function RouterStatusSection() {
  const status = useQuery({
    queryKey: mcpKeys.status,
    queryFn: () => request('mcp-router', McpRouterStatusDocument),
  });
  const record = status.data?.routerStatus;

  return (
    <CardLayout
      level={2}
      title="mcp-router"
      description="Its settings are changed signed in to mcp-router itself."
      contentSlot={
        record === undefined ? (
          <LoadState compact query={status} what="mcp-router's status" count={0} />
        ) : (
          <PropertyList
            contentSlot={
              <>
                <PropertyRow label="Version" value={record.version} />
                <PropertyRow label="Up for" value={formatDuration(record.uptimeSeconds)} />
                <PropertyRow label="Servers" value={`${record.runningCount} running of ${record.serverCount}`} />
                <PropertyRow
                  label="Gathered endpoint"
                  value={AGGREGATE_MCP_PATH}
                  valueClassName="font-mono"
                  hint="Every enabled server's tools as <server>__<tool>, at this path on mcp-router's address."
                />
                <PropertyRow
                  label="Endpoints need a key"
                  value={record.mcpOpen ? 'No: open on the private network' : 'Yes'}
                />
                <PropertyRow label="Programs stop when idle for" value={describeTimeout(null, record.idleTimeoutMs)} />
                <PropertyRow label="Announces itself on the network" value={record.lanAdvertise ? 'Yes' : 'No'} />
                <PropertyRow label="Watches the network for servers" value={record.lanDiscovery ? 'Yes' : 'No'} />
              </>
            }
          />
        )
      }
    />
  );
}
