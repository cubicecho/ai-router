import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { type ServerFieldsFragment, ServersDocument } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { LoadState } from '@/components/load-state';
import { Button } from '@/components/ui/button';
import { Plus, Server } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { SERVERS_QUERY_KEYS } from '@/servers/query-keys';
import { ServerDialog } from '@/servers/server-dialog';
import { ServerRow } from '@/servers/server-row';
import { SettingsTabLayout } from '@/shell/settings-tab-layout';

/** Which dialog is open: none, a new server, or one server by id. */
type Editing = { kind: 'none' } | { kind: 'new' } | { kind: 'edit'; server: ServerFieldsFragment };

/** The MCP servers: add, edit, test and delete. */
export function ServersRoute() {
  const servers = useQuery({ queryKey: SERVERS_QUERY_KEYS.all, queryFn: () => request(ServersDocument) });
  const [editing, setEditing] = useState<Editing>({ kind: 'none' });
  const rows = servers.data?.servers ?? [];
  const add = (
    <Button variant="info" iconSlot={<Plus />} onClick={() => setEditing({ kind: 'new' })} content="New MCP server" />
  );
  return (
    <SettingsTabLayout
      description="MCP servers, set up once with their secrets. A workspace picks which of them it offers at /mcp/w/<workspace>."
      actionSlot={rows.length > 0 ? add : undefined}
      contentSlot={
        <>
          <LoadState
            query={servers}
            what="the MCP servers"
            count={rows.length}
            emptySlot={
              <EmptyState
                title="No MCP servers yet"
                iconSlot={<Server />}
                description="Add one to give your workspaces tools: a URL, or a command the app runs, such as npx -y @modelcontextprotocol/server-github."
                actionSlot={add}
              />
            }
          />
          {rows.length > 0 ? (
            <CardLayout
              level={2}
              title="All MCP servers"
              contentSlot={
                <List
                  label="MCP servers"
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
