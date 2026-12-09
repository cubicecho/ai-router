import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { type ServerFieldsFragment, ServersDocument } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { Button } from '@/components/ui/button';
import { Plus, Server } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { SERVERS_QUERY_KEYS } from '@/servers/query-keys';
import { ServerDialog } from '@/servers/server-dialog';
import { ServerRow } from '@/servers/server-row';

/** Which dialog is open: none, a new server, or one server by id. */
type Editing = { kind: 'none' } | { kind: 'new' } | { kind: 'edit'; server: ServerFieldsFragment };

/** The MCP servers: add, edit, test and delete. */
export function ServersRoute() {
  const servers = useQuery({ queryKey: SERVERS_QUERY_KEYS.all, queryFn: () => request(ServersDocument) });
  const [editing, setEditing] = useState<Editing>({ kind: 'none' });
  const rows = servers.data?.servers ?? [];
  const add = (
    <Button variant="info" iconSlot={<Plus />} onClick={() => setEditing({ kind: 'new' })} content="New server" />
  );
  return (
    <PageLayout
      width="page"
      title="Servers"
      description="MCP servers, set up once with their secrets. A space picks which of them its /mcp offers."
      actionSlot={rows.length > 0 ? add : undefined}
      contentSlot={
        <>
          <LoadState
            query={servers}
            what="the servers"
            count={rows.length}
            emptySlot={
              <EmptyState
                title="No servers yet"
                iconSlot={<Server />}
                description="Add one to give your spaces tools: a URL, or a command the app runs, such as npx -y @modelcontextprotocol/server-github."
                actionSlot={add}
              />
            }
          />
          {rows.length > 0 ? (
            <CardLayout
              level={2}
              title="All servers"
              contentSlot={
                <List
                  label="Servers"
                  contentSlot={rows.map((server) => (
                    <ServerRow key={server.id} server={server} onEdit={() => setEditing({ kind: 'edit', server })} />
                  ))}
                />
              }
            />
          ) : null}
          {editing.kind === 'none' ? null : (
            <ServerDialog
              key={editing.kind === 'edit' ? editing.server.id : 'new'}
              open
              onOpenChange={(open) => {
                if (!open) {
                  setEditing({ kind: 'none' });
                }
              }}
              server={editing.kind === 'edit' ? editing.server : null}
            />
          )}
        </>
      }
    />
  );
}
