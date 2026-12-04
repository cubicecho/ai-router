import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { LanServersDocument, type LanServersQuery } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { RowMeta } from '@/components/row-meta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Plus } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { InstallDialog } from './install-dialog';

/** One server found on the local network. */
type LanServer = LanServersQuery['lanServers']['servers'][number];

/**
 * The header row the add dialog offers for a server that wants credentials but names no header: the one most MCP
 * servers, the router's own door among them, take a bare key in.
 */
const GUESSED_KEY_HEADER = 'X-Api-Key';

/** How often the list is read again while the page is open: servers come and go on the network, in milliseconds. */
const REFRESH_MS = 15_000;

/**
 * What a found server asks of whoever adds it.
 *
 * @param server - The found server.
 * @returns A badge naming the headers it needs, or saying it needs credentials before it says what it is; null when
 * it needs neither.
 */
function credentialsBadge(server: LanServer) {
  if (server.requiredHeaders.length > 0) {
    return <Badge variant="outline">Needs {server.requiredHeaders.join(', ')}</Badge>;
  }
  if (server.needsCredentials) {
    return <Badge variant="outline">Needs credentials</Badge>;
  }
  return null;
}

/**
 * The header names the add dialog opens with, each an empty row.
 *
 * @param server - The found server.
 * @returns The headers it announces; when it announces none but wants credentials, one row for a key.
 */
function headerNamesToFill(server: LanServer): readonly string[] {
  if (server.requiredHeaders.length === 0 && server.needsCredentials) {
    return [GUESSED_KEY_HEADER];
  }
  return server.requiredHeaders;
}

/**
 * The name a found server is listed under.
 *
 * @param server - The found server.
 * @returns What it says it is, or its mDNS instance name when it says nothing.
 */
function titleOf(server: LanServer): string {
  return server.title ?? server.serverName ?? server.key;
}

/**
 * The MCP servers found on the local network, each offered to add as an HTTP server. Nothing is added until a person
 * adds it: anything on the network can advertise. Draws nothing while the router isn't watching (`MDNS_DISCOVER`).
 */
export function LanServersSection() {
  const [adding, setAdding] = useState<LanServer | null>(null);
  const found = useQuery({
    queryKey: ['lanServers'],
    queryFn: () => request(LanServersDocument),
    refetchInterval: REFRESH_MS,
  });
  if (found.data?.lanServers.watching === false) {
    return null;
  }
  const rows = found.data?.lanServers.servers ?? [];

  return (
    <CardLayout
      level={2}
      title="On your network"
      description="MCP servers announced on the local network. Anything there can announce itself, so add only one you trust."
      contentSlot={
        <>
          <LoadState
            compact
            query={found}
            what="the servers on your network"
            count={rows.length}
            emptySlot={<EmptyState compact title="Nothing found on the network yet." />}
          />
          <List
            label="MCP servers on your network"
            contentSlot={rows.map((server) => (
              <ListItem
                key={server.key}
                title={titleOf(server)}
                meta={
                  <RowMeta
                    facts={[
                      titleOf(server) === server.key ? null : server.key,
                      server.version === null ? null : `v${server.version}`,
                      server.url,
                    ]}
                    badgesSlot={credentialsBadge(server)}
                  />
                }
                actionSlot={
                  server.addedAs === null ? (
                    <Button
                      variant="outline"
                      size="sm"
                      iconSlot={<Plus />}
                      onClick={() => setAdding(server)}
                      content="Add"
                    />
                  ) : (
                    <Badge variant="secondary">Added as {server.addedAs}</Badge>
                  )
                }
              />
            ))}
          />
          {adding === null ? null : (
            <InstallDialog
              key={adding.key}
              open
              onOpenChange={(open) => (open ? undefined : setAdding(null))}
              prefill={{ name: adding.suggestedName, url: adding.url, headerNames: headerNamesToFill(adding) }}
            />
          )}
        </>
      }
    />
  );
}
