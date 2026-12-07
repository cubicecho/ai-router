import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import {
  LanServerState,
  type McpLanDiscoveryFieldsFragment,
  McpLanServersDocument,
  McpSetLanServerDismissedDocument,
} from '@/__generated__/mcp-router';
import { CardLayout } from '@/components/card-layout';
import { Collapsible } from '@/components/collapsible';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { RowMeta } from '@/components/row-meta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Plus, Undo2, X } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { InstallDialog } from './install-dialog';

/** One server found on the local network. */
type LanServer = McpLanDiscoveryFieldsFragment['servers'][number];

/**
 * Says what a found server is called.
 *
 * @param server - The server as discovery reports it.
 * @returns Its title, else the name it gave itself, else the key it is announced under (all a server that wants
 * credentials before saying anything has).
 */
function nameOf(server: LanServer): string {
  return server.title ?? server.name ?? server.key;
}

/** How often the list is read again while the page is open: servers come and go on the network, in milliseconds. */
const REFRESH_MS = 15_000;

/** The query key of what was found. */
const LAN_KEY = ['mcp-router', 'lan-servers'];

/** What the installed servers are, for linking one already added. */
export interface LanServersSectionProps {
  /** Each installed server's id, by its name. */
  serverIds: ReadonlyMap<string, string>;
}

/**
 * The MCP servers other hosts announce on the local network, each offered to add as an HTTP server, or to hide. None
 * is added until a person adds it: anything on the network can announce itself. Draws nothing while mcp-router isn't
 * watching the network.
 */
export function LanServersSection({ serverIds }: LanServersSectionProps) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState<LanServer | null>(null);
  const found = useQuery({
    queryKey: LAN_KEY,
    queryFn: () => request('mcp-router', McpLanServersDocument, { limit: 100 }),
    refetchInterval: REFRESH_MS,
  });
  const dismiss = useMutation({
    mutationFn: (variables: { key: string; dismissed: boolean }) =>
      request('mcp-router', McpSetLanServerDismissedDocument, variables),
    onSuccess: ({ setLanServerDismissed }) => queryClient.setQueryData(LAN_KEY, { lanServers: setLanServerDismissed }),
  });
  if (found.data?.lanServers.enabled === false) {
    return null;
  }
  const all = found.data?.lanServers.servers ?? [];
  const offered = all.filter((server) => server.state !== LanServerState.Dismissed);
  const hidden = all.filter((server) => server.state === LanServerState.Dismissed);

  const actionOf = (server: LanServer) => {
    if (server.state === LanServerState.Dismissed) {
      return (
        <Button
          variant="outline"
          size="sm"
          iconSlot={<Undo2 />}
          onClick={() => dismiss.mutate({ key: server.key, dismissed: false })}
          content="Offer again"
        />
      );
    }
    if (server.state === LanServerState.Added && server.serverName !== null) {
      const serverId = serverIds.get(server.serverName);
      return serverId === undefined ? (
        <Badge variant="secondary">Added as {server.serverName}</Badge>
      ) : (
        <Button
          variant="outline"
          size="sm"
          linkSlot={<Link to="/mcp-router/servers/$serverId" params={{ serverId }} />}
          content={`Open ${server.serverName}`}
        />
      );
    }
    return (
      <>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Hide ${nameOf(server)}`}
          iconSlot={<X />}
          onClick={() => dismiss.mutate({ key: server.key, dismissed: true })}
        />
        <Button variant="outline" size="sm" iconSlot={<Plus />} onClick={() => setAdding(server)} content="Add" />
      </>
    );
  };
  const rowOf = (server: LanServer) => (
    <ListItem
      key={server.key}
      title={nameOf(server)}
      description={server.url}
      meta={
        <RowMeta
          facts={[server.host, server.version === '' ? undefined : `v${server.version}`]}
          badgesSlot={
            server.requiredHeaders.length > 0 ? (
              <Badge variant="outline">Needs {server.requiredHeaders.join(', ')}</Badge>
            ) : undefined
          }
        />
      }
      actionSlot={actionOf(server)}
    />
  );

  return (
    <CardLayout
      level={2}
      title="On your network"
      description="MCP servers other hosts announce on the local network. Anything there can announce itself, so add only one you trust."
      contentSlot={
        <>
          <LoadState
            compact
            query={found}
            what="the servers on your network"
            count={offered.length}
            emptySlot={<EmptyState compact title="Nothing found on the network yet." />}
          />
          <List label="MCP servers on your network" contentSlot={offered.map(rowOf)} />
          {hidden.length > 0 ? (
            <Collapsible
              title={`Hidden (${hidden.length})`}
              contentSlot={<List label="Hidden servers" contentSlot={hidden.map(rowOf)} />}
            />
          ) : null}
          {adding === null ? null : (
            <InstallDialog
              key={adding.key}
              open
              onOpenChange={(open) => (open ? undefined : setAdding(null))}
              prefill={{
                discovered: { key: adding.key, ...(adding.name ? { name: adding.name } : {}) },
                name: adding.suggestedName,
                url: adding.url,
                headerNames: adding.requiredHeaders,
              }}
            />
          )}
        </>
      }
    />
  );
}
