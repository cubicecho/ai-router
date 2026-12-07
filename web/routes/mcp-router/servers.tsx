import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { McpRegistriesDocument, McpServersDocument } from '@/__generated__/mcp-router';
import { CardLayout } from '@/components/card-layout';
import { DetailTabBar, DetailTabPanel, DetailTabs, useDetailTab } from '@/components/detail-tabs';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { RowMeta, rowNameFact } from '@/components/row-meta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Plug, Plus } from '@/components/ui/icons';
import { TOOLS_LIST_DEFAULTS } from '@/defaults';
import { joinStats } from '@/lib/format';
import { request } from '@/lib/gql';
import { InstallDialog } from '@/tools/install-dialog';
import { LanServersSection } from '@/tools/lan-servers-section';
import { RegistriesSection } from '@/tools/registries-section';
import { RouterStatusSection } from '@/tools/router-status-section';
import { ServerStateBadge } from '@/tools/server-state-badge';
import { SERVERS_PAGE_TAB_LABELS, SERVERS_PAGE_TABS } from '@/tools/server-tabs';
import { describeSource, describeTransport, serverMcpPath, sourceOf, transportOf } from '@/tools/shapes';

/** Every MCP server mcp-router serves, the servers found on the network, and the registries they come from. */
export function ServersRoute() {
  const [isInstalling, setIsInstalling] = useState(false);
  const { tab, showTab } = useDetailTab(SERVERS_PAGE_TABS);
  const servers = useQuery({
    queryKey: ['mcp-router', 'servers', 'list'],
    queryFn: () => request('mcp-router', McpServersDocument, { limit: TOOLS_LIST_DEFAULTS.serverLimit }),
  });
  // The Registries tab reads the same query, so its count costs nothing more.
  const registries = useQuery({
    queryKey: ['mcp-router', 'registries'],
    queryFn: () => request('mcp-router', McpRegistriesDocument),
  });
  const rows = servers.data?.servers ?? [];
  const runtimes = new Map((servers.data?.serverRuntimes ?? []).map((runtime) => [runtime.name, runtime]));
  const add = (
    <Button variant="positive" iconSlot={<Plus />} onClick={() => setIsInstalling(true)} content="Add server" />
  );

  return (
    <DetailTabs
      value={tab}
      onValueChange={showTab}
      contentSlot={
        <PageLayout
          width="page"
          title="MCP Servers"
          description="The MCP servers mcp-router serves, each at /mcp/<name> on its address."
          actionSlot={tab === 'servers' && rows.length > 0 ? add : undefined}
          headerBarSlot={
            <DetailTabBar
              tabs={SERVERS_PAGE_TABS}
              labels={SERVERS_PAGE_TAB_LABELS}
              label="MCP servers, or registries"
              trailingSlot={{
                servers: servers.data === undefined ? undefined : <Badge variant="secondary">{rows.length}</Badge>,
                registries:
                  registries.data === undefined ? undefined : (
                    <Badge variant="secondary">{registries.data.registries.length}</Badge>
                  ),
              }}
            />
          }
          contentSlot={
            <>
              <DetailTabPanel
                value="servers"
                contentSlot={
                  <>
                    <LoadState
                      query={servers}
                      what="the servers"
                      count={rows.length}
                      emptySlot={
                        <EmptyState
                          iconSlot={<Plug />}
                          title="No MCP servers yet"
                          description="Install one from a registry, npm or PyPI, or add a program or an HTTP address by hand."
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
                            label="MCP servers"
                            contentSlot={rows.map((server) => (
                              <ListItem
                                key={server.id}
                                title={server.displayName ?? server.name}
                                description={joinStats(
                                  describeTransport(transportOf(server.transport)),
                                  describeSource(sourceOf(server.source)),
                                )}
                                meta={
                                  <RowMeta
                                    facts={[rowNameFact(server.displayName, server.name), serverMcpPath(server.name)]}
                                    badgesSlot={
                                      server.enabled ? (
                                        <ServerStateBadge state={runtimes.get(server.name)?.state} />
                                      ) : (
                                        <Badge variant="outline">Off</Badge>
                                      )
                                    }
                                  />
                                }
                                linkSlot={<Link to="/mcp-router/servers/$serverId" params={{ serverId: server.id }} />}
                              />
                            ))}
                          />
                        }
                      />
                    ) : null}
                    <LanServersSection serverIds={new Map(rows.map((server) => [server.name, server.id]))} />
                    <RouterStatusSection />
                  </>
                }
              />
              <DetailTabPanel value="registries" contentSlot={<RegistriesSection />} />
              <InstallDialog open={isInstalling} onOpenChange={setIsInstalling} />
            </>
          }
        />
      }
    />
  );
}
