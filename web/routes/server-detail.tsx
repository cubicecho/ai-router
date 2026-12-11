import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { ServerCapabilitiesDocument, ServerDocument } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { LoadState } from '@/components/load-state';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { CapabilityTabs } from '@/servers/capability-tabs';
import { SERVERS_QUERY_KEYS } from '@/servers/query-keys';
import { reachOf } from '@/servers/server-row';
import { SettingsTabLayout } from '@/shell/settings-tab-layout';

/** One MCP server: what it offers, a tab each for its tools, resources and prompts, each to try by hand, and its activity. */
export function ServerDetailRoute() {
  const { id } = useParams({ from: '/app/settings/servers/$id' });
  const server = useQuery({
    queryKey: SERVERS_QUERY_KEYS.one(id),
    queryFn: () => request(ServerDocument, { id }),
  });
  const capabilities = useQuery({
    queryKey: SERVERS_QUERY_KEYS.capabilities(id),
    queryFn: () => request(ServerCapabilitiesDocument, { id }),
    // The built-in server is served by the app itself, and tried from a workspace's tools URL instead.
    enabled: server.data?.server?.enabled === true && server.data.server.kind !== 'builtin',
  });
  const row = server.data?.server;
  const offer = capabilities.data?.serverCapabilities;
  const back = (
    <Button
      variant="outline"
      iconSlot={<ArrowLeft />}
      linkSlot={<Link to="/settings/servers" />}
      content="MCP servers"
    />
  );
  return (
    <SettingsTabLayout
      description="Try what an MCP server offers by hand, through the app's own connection to it. A tool call counts in its runtime."
      actionSlot={back}
      contentSlot={
        <>
          <LoadState
            query={server}
            what="the MCP server"
            record={row}
            notFoundLabel="MCP server not found"
            level={2}
            description="There is no MCP server with that id. It may have been deleted."
          />
          {row?.kind === 'builtin' ? (
            <Alert
              variant="info"
              title={`${row.name} is built in`}
              description="The app serves its list_agents and run_agent itself. Switch it on in a workspace and call them there, as agents__list_agents and agents__run_agent."
            />
          ) : null}
          {row === undefined || row === null || row.kind === 'builtin' ? null : (
            <CardLayout
              level={2}
              title={row.name}
              titleClassName="font-mono"
              description={[
                reachOf(row),
                row.isolation === 'handle' ? 'Per session: each try runs on an instance of its own' : null,
              ]
                .filter((part) => part !== null)
                .join(' · ')}
              actionSlot={
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!row.enabled}
                  loading={capabilities.isFetching}
                  onClick={() => void capabilities.refetch()}
                  content="List again"
                />
              }
              loading={row.enabled && capabilities.isPending}
              contentSlot={
                row.enabled ? (
                  <>
                    <LoadState
                      query={capabilities}
                      what="what it offers"
                      record={offer}
                      notFoundLabel="Nothing listed"
                    />
                    {offer === undefined ? null : (
                      <div className="grid gap-4">
                        {offer.error === null ? null : (
                          <Alert
                            variant="destructive"
                            title="It could not be listed in full"
                            description={offer.error}
                          />
                        )}
                        <CapabilityTabs serverId={id} capabilities={offer} />
                      </div>
                    )}
                  </>
                ) : (
                  <Alert
                    title="It is turned off"
                    description="Turn it on in MCP servers to try what it offers. No workspace offers its tools while it is off."
                  />
                )
              }
            />
          )}
        </>
      }
    />
  );
}
