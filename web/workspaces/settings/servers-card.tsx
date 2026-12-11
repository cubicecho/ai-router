import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import {
  AddWorkspaceServerDocument,
  RemoveWorkspaceServerDocument,
  UpdateWorkspaceDocument,
  WorkspaceServerOverridesDocument,
  WorkspacesToolModeEnum,
} from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { joinStats } from '@/lib/format';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { WORKSPACES_QUERY_KEYS } from '@/workspaces/query-keys';
import {
  type LinkOverrides,
  type OverriddenServer,
  ServerOverridesDialog,
} from '@/workspaces/settings/server-overrides-dialog';
import type { SettingsChoices, SettingsWorkspace } from '@/workspaces/settings/types';

/** What the servers card is given. */
export interface ServersCardProps {
  workspace: SettingsWorkspace;
  servers: SettingsChoices['servers'];
}

/** One switch's change. */
interface ServerToggle {
  serverId: string;
  isOn: boolean;
}

/**
 * What a server's switch means for the workspace.
 *
 * @param kind - The server's kind.
 * @param isOn - Whether the workspace uses it.
 * @returns The row's line.
 */
function describeUse(kind: SettingsChoices['servers'][number]['kind'], isOn: boolean): string {
  if (kind === 'builtin') {
    return isOn
      ? "Used: its tasks start other workspaces' agents, so its own agents take no work"
      : "Not used. On, its tasks can start other workspaces' agents, and its own agents take no work";
  }
  return isOn ? 'Used by this workspace' : 'Not used';
}

/**
 * Tells whether a link overrides anything of its server.
 *
 * @param link - The link's overrides, or undefined before they are read.
 * @returns True when it sets a url, arguments, or any header or variable.
 */
function isOverridden(link: LinkOverrides | undefined): boolean {
  if (link === undefined) {
    return false;
  }
  const setsSecrets = link.envNames.length > 0 || link.headerNames.length > 0;
  return setsSecrets || link.args != null || link.url != null;
}

/**
 * The server as its overrides dialog edits it, for a kind the app dials.
 *
 * @param server - The server.
 * @returns It, or undefined for the built-in server, which takes no overrides.
 */
function overridable(server: SettingsChoices['servers'][number]): OverriddenServer | undefined {
  const { id, name, kind } = server;
  return kind === 'url' || kind === 'command' ? { id, name, kind } : undefined;
}

/**
 * Which MCP servers' tools the workspace offers at /mcp/w/<workspace>: a switch per server, which are turned off for
 * every workspace, and the overrides of each dialled one it uses.
 *
 * @param props - The workspace and every server.
 * @returns The card.
 */
export function ServersCard({ workspace, servers }: ServersCardProps) {
  const invalidate = useInvalidate();
  const used = new Set(workspace.servers.map((server) => server.id));
  const [editing, setEditing] = useState<OverriddenServer | null>(null);
  const overrides = useQuery({
    queryKey: [...WORKSPACES_QUERY_KEYS.bySlug(workspace.slug), 'server-overrides'],
    queryFn: () => request(WorkspaceServerOverridesDocument, { workspaceId: workspace.id }),
  });
  const linkOf = new Map((overrides.data?.workspaceServers ?? []).map((link) => [link.serverId, link]));
  const editedLink = editing === null ? undefined : linkOf.get(editing.id);
  const toggle = useMutation({
    mutationFn: async ({ serverId, isOn }: ServerToggle) => {
      const variables = { workspaceId: workspace.id, serverId };
      await (isOn ? request(AddWorkspaceServerDocument, variables) : request(RemoveWorkspaceServerDocument, variables));
    },
    onSuccess: () => invalidate(WORKSPACES_QUERY_KEYS.all),
    meta: { success: 'Saved' },
  });
  const setLoader = useMutation({
    mutationFn: (isLoader: boolean) =>
      request(UpdateWorkspaceDocument, {
        id: workspace.id,
        set: { toolMode: isLoader ? WorkspacesToolModeEnum.Loader : WorkspacesToolModeEnum.List },
      }),
    onSuccess: () => invalidate(WORKSPACES_QUERY_KEYS.all),
    meta: { success: 'Saved' },
  });
  const isLoader = setLoader.isPending ? setLoader.variables : workspace.toolMode === WorkspacesToolModeEnum.Loader;
  return (
    <>
      <CardLayout
        level={2}
        title="MCP servers"
        description="The MCP servers whose tools its tasks and apps may use, named <server>__<tool> at its tools URL."
        actionSlot={
          <Button variant="outline" size="sm" linkSlot={<Link to="/settings/servers" />} content="Manage MCP servers" />
        }
        emptySlot={
          <EmptyState
            compact
            title="No MCP servers yet."
            actionSlot={
              <Button
                variant="outline"
                size="sm"
                linkSlot={<Link to="/settings/servers" />}
                content="Add an MCP server"
              />
            }
          />
        }
        contentSlot={
          servers.length === 0 ? null : (
            <div className="flex flex-col gap-4">
              <List
                label="How the tools are listed"
                contentSlot={
                  <ListItem
                    title="Loader mode"
                    description={
                      isLoader
                        ? 'Lists search_tools, load_tools and call_tool in place of every tool, for clients that send every schema with every request'
                        : 'Lists every tool. On, it lists search_tools, load_tools and call_tool instead, however many tools there are'
                    }
                    actionSlot={
                      <Switch
                        checked={isLoader}
                        disabled={setLoader.isPending}
                        aria-label="Loader mode"
                        onCheckedChange={(checked) => setLoader.mutate(checked)}
                      />
                    }
                  />
                }
              />
              <List
                label="MCP servers"
                contentSlot={servers.map((server) => {
                  const isOn =
                    toggle.isPending && toggle.variables.serverId === server.id
                      ? toggle.variables.isOn
                      : used.has(server.id);
                  const link = linkOf.get(server.id);
                  const dialled = overridable(server);
                  const canOverride = isOn && link !== undefined && dialled !== undefined;
                  return (
                    <ListItem
                      key={server.id}
                      title={server.name}
                      titleClassName="font-mono"
                      description={joinStats(
                        describeUse(server.kind, isOn),
                        isOn && isOverridden(link) ? 'With overrides' : null,
                        server.enabled ? null : 'Turned off for every workspace',
                      )}
                      actionSlot={
                        <>
                          {canOverride ? (
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`Overrides of ${server.name}`}
                              onClick={() => setEditing(dialled)}
                              content="Overrides"
                            />
                          ) : null}
                          <Switch
                            checked={isOn}
                            disabled={toggle.isPending}
                            aria-label={`Use ${server.name}`}
                            onCheckedChange={(checked) => toggle.mutate({ serverId: server.id, isOn: checked })}
                          />
                        </>
                      }
                    />
                  );
                })}
              />
            </div>
          )
        }
      />
      {editing === null || editedLink === undefined ? null : (
        <ServerOverridesDialog
          key={editing.id}
          open
          onOpenChange={(open) => {
            if (!open) {
              setEditing(null);
            }
          }}
          workspaceId={workspace.id}
          server={editing}
          link={editedLink}
        />
      )}
    </>
  );
}
