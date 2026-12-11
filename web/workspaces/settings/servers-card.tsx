import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AddWorkspaceServerDocument, RemoveWorkspaceServerDocument } from '@/__generated__/graphql';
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
 * Which MCP servers' tools the workspace offers at /mcp/w/<workspace>: a switch per server, and which are turned off
 * for every workspace.
 *
 * @param props - The workspace and every server.
 * @returns The card.
 */
export function ServersCard({ workspace, servers }: ServersCardProps) {
  const invalidate = useInvalidate();
  const used = new Set(workspace.servers.map((server) => server.id));
  const toggle = useMutation({
    mutationFn: async ({ serverId, isOn }: ServerToggle) => {
      const variables = { workspaceId: workspace.id, serverId };
      await (isOn ? request(AddWorkspaceServerDocument, variables) : request(RemoveWorkspaceServerDocument, variables));
    },
    onSuccess: () => invalidate(WORKSPACES_QUERY_KEYS.all),
    meta: { success: 'Saved' },
  });
  return (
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
          <List
            label="MCP servers"
            contentSlot={servers.map((server) => {
              const isOn =
                toggle.isPending && toggle.variables.serverId === server.id
                  ? toggle.variables.isOn
                  : used.has(server.id);
              return (
                <ListItem
                  key={server.id}
                  title={server.name}
                  titleClassName="font-mono"
                  description={joinStats(
                    describeUse(server.kind, isOn),
                    server.enabled ? null : 'Turned off for every workspace',
                  )}
                  actionSlot={
                    <Switch
                      checked={isOn}
                      disabled={toggle.isPending}
                      aria-label={`Use ${server.name}`}
                      onCheckedChange={(checked) => toggle.mutate({ serverId: server.id, isOn: checked })}
                    />
                  }
                />
              );
            })}
          />
        )
      }
    />
  );
}
