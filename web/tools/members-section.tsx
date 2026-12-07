import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { McpServersDocument, type McpWorkspaceFieldsFragment } from '@/__generated__/mcp-router';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { RowMeta, rowNameFact } from '@/components/row-meta';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { request } from '@/lib/gql';
import { ServerStateBadge } from './server-state-badge';
import { describeTransport, transportOf } from './shapes';
import { memberInputOf, saveInputOf, useSaveWorkspace } from './workspace-save';

/** The most servers read to name the members: what mcp-router's cost bound allows beside their live state. */
const SERVER_LIMIT = 200;

/**
 * Names the overrides a member carries.
 *
 * @param member - The member.
 * @returns Any of "Env vars", "Arguments", "Headers" and "URL"; an empty one doesn't count.
 */
function overridesOf(member: McpWorkspaceFieldsFragment['members'][number]): string[] {
  const isSet = (value: unknown) =>
    value !== null && (Array.isArray(value) ? value.length > 0 : Object.keys(value as object).length > 0);
  return [
    isSet(member.env) ? 'Env vars' : null,
    isSet(member.args) ? 'Arguments' : null,
    isSet(member.headers) ? 'Headers' : null,
    member.url === null ? null : 'URL',
  ].filter((label) => label !== null);
}

/** What the members section is given. */
export interface MembersSectionProps {
  workspace: McpWorkspaceFieldsFragment;
}

/**
 * A workspace's servers, each with a switch that takes it out of the workspace's endpoint without forgetting what it
 * runs with there. Untitled: its tab names it.
 */
export function MembersSection({ workspace }: MembersSectionProps) {
  const servers = useQuery({
    queryKey: ['mcp-router', 'servers', 'list'],
    queryFn: () => request('mcp-router', McpServersDocument, { limit: SERVER_LIMIT }),
  });
  const save = useSaveWorkspace();
  const byId = new Map((servers.data?.servers ?? []).map((server) => [server.id, server]));
  const runtimes = new Map((servers.data?.serverRuntimes ?? []).map((runtime) => [runtime.name, runtime]));

  const switchMember = (serverId: string, enabled: boolean) =>
    save.mutate({
      ...saveInputOf(workspace),
      members: workspace.members.map((member) =>
        member.serverId === serverId ? { ...memberInputOf(member), enabled } : memberInputOf(member),
      ),
    });

  return (
    <CardLayout
      level={2}
      description="The servers this workspace serves. Switch one off to take it out of the endpoint and keep what it runs with here. Edit the workspace to choose others."
      contentSlot={
        workspace.members.length === 0 ? (
          <EmptyState compact title="It has no servers yet. Edit it to choose some." />
        ) : (
          <List
            label="Servers in this workspace"
            contentSlot={workspace.members.map((member) => {
              const server = byId.get(member.serverId);
              const name = server?.name ?? member.serverId;
              return (
                <ListItem
                  key={member.id}
                  leadingSlot={
                    <Switch
                      checked={member.enabled}
                      disabled={save.isPending}
                      onCheckedChange={(on) => switchMember(member.serverId, on)}
                      aria-label={`${name} takes calls here`}
                    />
                  }
                  title={
                    server === undefined ? (
                      name
                    ) : (
                      <Link
                        to="/mcp-router/servers/$serverId"
                        params={{ serverId: server.id }}
                        className="underline-offset-2 hover:underline"
                      >
                        {server.displayName ?? server.name}
                      </Link>
                    )
                  }
                  description={
                    overridesOf(member).length === 0 ? undefined : `Its own here: ${overridesOf(member).join(', ')}`
                  }
                  meta={
                    <RowMeta
                      facts={[server === undefined ? null : rowNameFact(server.displayName, server.name)]}
                      badgesSlot={
                        server === undefined ? (
                          servers.data === undefined ? undefined : (
                            <Badge variant="warning-soft">Not installed</Badge>
                          )
                        ) : (
                          <>
                            <Badge variant="secondary">{describeTransport(transportOf(server.transport))}</Badge>
                            <ServerStateBadge state={runtimes.get(server.name)?.state} />
                          </>
                        )
                      }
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
