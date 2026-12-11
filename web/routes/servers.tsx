import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { type ServerFieldsFragment, ServersDocument } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { LoadState } from '@/components/load-state';
import { Button } from '@/components/ui/button';
import { Plus, Server } from '@/components/ui/icons';
import { MS_PER_SECOND } from '@/consts';
import { SERVERS_PAGE_DEFAULTS } from '@/defaults';
import { formatCount } from '@/lib/format';
import { request } from '@/lib/gql';
import { matchesSearch } from '@/lib/search';
import { SERVERS_QUERY_KEYS } from '@/servers/query-keys';
import { ServerDialog } from '@/servers/server-dialog';
import { textFromArgs } from '@/servers/server-draft';
import { ServerRow } from '@/servers/server-row';
import { ListSearchBar, useListSearch } from '@/shell/list-search';
import { SettingsTabLayout } from '@/shell/settings-tab-layout';

/** Which dialog is open: none, a new server, or one server by id. */
type Editing = { kind: 'none' } | { kind: 'new' } | { kind: 'edit'; server: ServerFieldsFragment };

/** The MCP servers, with what each is doing, asked for again every few seconds: search, add, edit, test, restart and delete. */
export function ServersRoute() {
  const servers = useQuery({
    queryKey: SERVERS_QUERY_KEYS.all,
    queryFn: () => request(ServersDocument),
    refetchInterval: SERVERS_PAGE_DEFAULTS.pollSeconds * MS_PER_SECOND,
  });
  const [editing, setEditing] = useState<Editing>({ kind: 'none' });
  const rows = servers.data?.servers ?? [];
  const search = useListSearch();
  const shown = rows.filter((server) =>
    matchesSearch(search.query, [server.name, server.url, server.command, textFromArgs(server.args)]),
  );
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
            <ListSearchBar
              label="Search MCP servers"
              search={search}
              status={`${shown.length} of ${formatCount(rows.length, 'MCP server')}`}
            />
          ) : null}
          {rows.length > 0 ? (
            <CardLayout
              level={2}
              title="All MCP servers"
              emptySlot={<EmptyState compact title={`No MCP servers match “${search.query}”.`} />}
              contentSlot={
                shown.length === 0 ? null : (
                  <List
                    label="MCP servers"
                    contentSlot={shown.map((server) => (
                      <ServerRow key={server.id} server={server} onEdit={() => setEditing({ kind: 'edit', server })} />
                    ))}
                  />
                )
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
