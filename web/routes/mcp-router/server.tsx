import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import {
  McpDeleteServerDocument,
  McpRestartServerDocument,
  McpServerDocument,
  McpServerRuntimeDocument,
  type McpServerRuntimeQuery,
  McpSignOutServerOAuthDocument,
  McpUpdateServerDocument,
  ServerRuntimeState,
} from '@/__generated__/mcp-router';
import { ConfirmButton } from '@/components/confirm-button';
import { DetailLoadPage } from '@/components/detail-load-page';
import { DetailTabBar, DetailTabPanel, DetailTabs, useDetailTab } from '@/components/detail-tabs';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { PageLayout } from '@/components/page-layout';
import { PageTitle } from '@/components/page-title';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Section } from '@/components/section';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { ArrowLeft, Pencil, RefreshCw } from '@/components/ui/icons';
import { forgetDeleted, invalidateAfterDelete } from '@/lib/deleted-record';
import { formatCount, formatDateTime } from '@/lib/format';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { stringRecordOf } from '@/lib/json';
import { shownText } from '@/lib/text';
import { ActivitySection } from '@/tools/activity-section';
import { SCOPE_SERVER } from '@/tools/capability-scope';
import { OAuthSignInButton } from '@/tools/oauth-sign-in-button';
import { OffBadge } from '@/tools/off-badge';
import { PromptsSection } from '@/tools/prompts-section';
import { mcpKeys } from '@/tools/query-keys';
import { ResourcesSection } from '@/tools/resources-section';
import { ServerDialog } from '@/tools/server-dialog';
import { ServerStateBadge } from '@/tools/server-state-badge';
import { SERVER_TAB_LABELS, SERVER_TABS } from '@/tools/server-tabs';
import {
  commandLine,
  describeSource,
  describeTimeout,
  envMetaOf,
  STDIO,
  serverMcpPath,
  sourceOf,
  transportOf,
} from '@/tools/shapes';
import { ToolsSection } from '@/tools/tools-section';

/** How often a server's live state is read again while it is starting, in milliseconds. */
const STARTING_POLL_MS = 2000;

/** A remote server's sign-in, as its live state reports it. */
type ServerSignIn = NonNullable<McpServerRuntimeQuery['serverRuntime']['oauth']>;

/**
 * Says whether mcp-router is signed in to a remote server, and until when.
 *
 * @param oauth - Its sign-in.
 * @returns Such as "Signed in until …"; just "Signed in" when it renews itself or has no end.
 */
function signInText({ signedIn, refreshable, expiresAt }: ServerSignIn): string {
  if (!signedIn) {
    return 'Not signed in';
  }
  if (refreshable || expiresAt === null) {
    return 'Signed in';
  }
  return `Signed in until ${formatDateTime(expiresAt)}`;
}

/**
 * Says how a remote server is reached, for its URL's row.
 *
 * @param headerCount - How many headers are sent with each request.
 * @returns Such as "Streamable HTTP, with 2 headers.".
 */
function httpHint(headerCount: number): string {
  return headerCount === 0 ? 'Streamable HTTP.' : `Streamable HTTP, with ${formatCount(headerCount, 'header')}.`;
}

/**
 * One MCP server, in tabs: how it runs and its live state, then the tools, resources and prompts it offers, each to
 * try, and the calls it has had.
 */
export function ServerRoute() {
  const { serverId } = useParams({ from: '/app/mcp-router/servers/$serverId' });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const invalidate = useInvalidate();
  const [isEditing, setIsEditing] = useState(false);
  const { tab, showTab } = useDetailTab(SERVER_TABS);
  const server = useQuery({
    queryKey: mcpKeys.server(serverId),
    queryFn: () => request('mcp-router', McpServerDocument, { id: serverId }),
  });
  const record = server.data?.server ?? undefined;
  const runtime = useQuery({
    queryKey: mcpKeys.serverRuntime(serverId),
    queryFn: async () => (await request('mcp-router', McpServerRuntimeDocument, { id: serverId })).serverRuntime,
    refetchInterval: (query) => (query.state.data?.state === ServerRuntimeState.Starting ? STARTING_POLL_MS : false),
  });
  const refresh = () => invalidate(mcpKeys.servers);
  const remove = useMutation({
    mutationFn: () => request('mcp-router', McpDeleteServerDocument, { id: serverId }),
    onSuccess: async () => {
      // Its workspaces lose it as a member.
      void invalidateAfterDelete(queryClient, mcpKeys.server(serverId), [mcpKeys.servers, mcpKeys.workspaces]);
      await navigate({ to: '/mcp-router/servers' });
      forgetDeleted(queryClient, mcpKeys.server(serverId));
    },
  });
  const restart = useMutation({
    mutationFn: () => request('mcp-router', McpRestartServerDocument, { id: serverId }),
    onSettled: refresh,
  });
  const switchOn = useMutation({
    mutationFn: (enabled: boolean) =>
      request('mcp-router', McpUpdateServerDocument, { id: serverId, input: { enabled } }),
    onSuccess: refresh,
  });
  const signOut = useMutation({
    mutationFn: () => request('mcp-router', McpSignOutServerOAuthDocument, { id: serverId }),
    onSuccess: refresh,
  });
  const back = (
    <Button
      variant="outline"
      size="sm"
      iconSlot={<ArrowLeft />}
      linkSlot={<Link to="/mcp-router/servers" />}
      content="MCP servers"
    />
  );

  if (record === undefined) {
    return (
      <DetailLoadPage
        title="MCP server"
        backSlot={back}
        query={server}
        what="this server"
        notFoundLabel="Server not found"
      />
    );
  }

  const title = record.displayName ?? record.name;
  const transport = transportOf(record.transport);
  const live = runtime.data;
  const oauth = live?.oauth ?? null;
  const needsSignIn = live?.state === ServerRuntimeState.NeedsAuth;
  const envMeta = envMetaOf(record.envMeta);
  const env = Object.entries(stringRecordOf(record.env));
  const unsetEnv = Object.entries(envMeta).filter(([envName, meta]) => {
    const isSet = env.some(([set]) => set === envName);
    return meta.isRequired === true && !isSet;
  });
  const path = serverMcpPath(record.name);
  const scope = { kind: SCOPE_SERVER, id: record.id, name: record.name } as const;

  return (
    <DetailTabs
      value={tab}
      onValueChange={showTab}
      contentSlot={
        <PageLayout
          title={
            <PageTitle
              title={title}
              badgesSlot={record.enabled ? <ServerStateBadge state={live?.state} /> : <OffBadge />}
            />
          }
          description={shownText(record.description)}
          backSlot={back}
          width="page"
          actionSlot={
            <>
              <Button variant="outline" iconSlot={<Pencil />} onClick={() => setIsEditing(true)} content="Edit" />
              <Button
                variant="outline"
                iconSlot={<RefreshCw />}
                loading={restart.isPending}
                disabled={!record.enabled}
                onClick={() => restart.mutate()}
                content="Restart"
              />
              {record.enabled ? (
                <ConfirmButton
                  title={`Turn ${record.name} off?`}
                  description="It takes no calls, at its own endpoint or the gathered one, and isn't asked what it offers. It is kept as it is, to turn on again."
                  confirmLabel="Turn off"
                  loading={switchOn.isPending}
                  onConfirm={() => switchOn.mutate(false)}
                  content="Turn off"
                />
              ) : (
                <Button
                  variant="outline"
                  loading={switchOn.isPending}
                  onClick={() => switchOn.mutate(true)}
                  content="Turn on"
                />
              )}
              <ConfirmButton
                title={`Delete ${record.name}?`}
                description="It is stopped, its sign-in forgotten and its installed package deleted. Every workspace it is in loses it, and clients using its endpoint stop finding it."
                requireText={record.name}
                loading={remove.isPending}
                onConfirm={() => remove.mutate()}
                content="Delete"
              />
            </>
          }
          headerBarSlot={<DetailTabBar tabs={SERVER_TABS} labels={SERVER_TAB_LABELS} label={`${title} sections`} />}
          contentSlot={
            <>
              <DetailTabPanel
                value="overview"
                contentSlot={
                  <>
                    {needsSignIn ? (
                      <Alert
                        variant="warning"
                        title="It asks for a sign-in"
                        description="It won't answer until mcp-router is signed in to it. The login opens in a new window."
                        actionSlot={<OAuthSignInButton id={record.id} name={record.name} />}
                      />
                    ) : null}
                    {live?.lastError === null || live?.lastError === undefined ? null : (
                      <Alert variant="destructive" title="Its last error" description={live.lastError} />
                    )}
                    {unsetEnv.length > 0 ? (
                      <Alert
                        variant="warning"
                        title="A required env var is not set"
                        description={`It needs ${unsetEnv.map(([envName]) => envName).join(', ')}. Edit it to set them.`}
                      />
                    ) : null}
                    <PropertyList
                      contentSlot={
                        <>
                          <PropertyRow
                            label="Endpoint"
                            value={path}
                            valueClassName="font-mono"
                            hint="On mcp-router's address. Through the gathered endpoint, /mcp, its tools are <name>__<tool>."
                            actionSlot={<CopyButton value={path} label="Copy the path" />}
                          />
                          {transport.type === STDIO ? (
                            <PropertyRow
                              label="Runs"
                              value={commandLine(transport)}
                              valueClassName="font-mono break-all"
                              hint={
                                transport.cwd === undefined ? 'A program mcp-router starts.' : `In ${transport.cwd}.`
                              }
                            />
                          ) : (
                            <PropertyRow
                              label="URL"
                              value={transport.url}
                              valueClassName="font-mono break-all"
                              hint={httpHint(Object.keys(transport.headers).length)}
                              actionSlot={<CopyButton value={transport.url} label="Copy URL" />}
                            />
                          )}
                          <PropertyRow label="From" value={describeSource(sourceOf(record.source))} />
                          <PropertyRow label="Takes calls" value={record.enabled ? 'Yes' : 'No'} />
                          {oauth === null ? null : (
                            <PropertyRow
                              label="Sign-in"
                              value={signInText(oauth)}
                              hint={oauth.clientId === null ? undefined : `With the client ${oauth.clientId}.`}
                              actionSlot={
                                oauth.signedIn ? (
                                  <ConfirmButton
                                    size="sm"
                                    title={`Sign out of ${record.name}?`}
                                    description="mcp-router forgets its tokens for it. It won't answer until it is signed in again."
                                    confirmLabel="Sign out"
                                    loading={signOut.isPending}
                                    onConfirm={() => signOut.mutate()}
                                    content="Sign out"
                                  />
                                ) : (
                                  // While it asks for a sign-in, the alert above offers it.
                                  !needsSignIn && <OAuthSignInButton id={record.id} name={record.name} />
                                )
                              }
                            />
                          )}
                          {transport.type === STDIO ? (
                            <PropertyRow
                              label="Stops when idle for"
                              value={describeTimeout(record.idleTimeoutMs, null)}
                            />
                          ) : null}
                          <PropertyRow label="A call may take" value={describeTimeout(record.callTimeoutMs, null)} />
                          {live?.pid === null || live?.pid === undefined ? null : (
                            <PropertyRow label="Process" value={String(live.pid)} valueClassName="font-mono" />
                          )}
                          {live?.startedAt === null || live?.startedAt === undefined ? null : (
                            <PropertyRow label="Started" value={formatDateTime(live.startedAt)} />
                          )}
                          {live?.callCount === null || live?.callCount === undefined ? null : (
                            <PropertyRow
                              label="Calls"
                              value={formatCount(live.callCount)}
                              hint={
                                live.lastCalledAt === null
                                  ? undefined
                                  : `The last at ${formatDateTime(live.lastCalledAt)}.`
                              }
                            />
                          )}
                        </>
                      }
                    />
                    {transport.type === STDIO ? (
                      <Section
                        title="Env vars"
                        description="Set in its environment when mcp-router starts it. Secret ones aren't shown."
                        contentSlot={
                          env.length === 0 ? (
                            <EmptyState compact title="No env vars set." />
                          ) : (
                            <PropertyList
                              contentSlot={env.map(([envName, value]) => (
                                <PropertyRow
                                  key={envName}
                                  label={envName}
                                  labelClassName="font-mono"
                                  value={
                                    envMeta[envName]?.isSecret === true ? <Badge variant="secondary">Set</Badge> : value
                                  }
                                  valueClassName="font-mono break-all"
                                  hint={envMeta[envName]?.description}
                                />
                              ))}
                            />
                          )
                        }
                      />
                    ) : null}
                    <Section
                      title="Workspaces"
                      description="The workspaces it is in. Each runs an instance of it of its own."
                      contentSlot={
                        record.memberships.length === 0 ? (
                          <EmptyState compact title="It is in no workspace." />
                        ) : (
                          <List
                            label="Workspaces it is in"
                            contentSlot={record.memberships.map((membership) =>
                              membership.workspace === null ? null : (
                                <ListItem
                                  key={membership.id}
                                  title={membership.workspace.name}
                                  meta={membership.enabled ? undefined : <Badge variant="outline">Off there</Badge>}
                                  linkSlot={
                                    <Link
                                      to="/mcp-router/workspaces/$workspaceId"
                                      params={{ workspaceId: membership.workspace.id }}
                                    />
                                  }
                                />
                              ),
                            )}
                          />
                        )
                      }
                    />
                  </>
                }
              />
              <DetailTabPanel value="tools" contentSlot={<ToolsSection scope={scope} enabled={record.enabled} />} />
              <DetailTabPanel
                value="resources"
                contentSlot={<ResourcesSection scope={scope} enabled={record.enabled} />}
              />
              <DetailTabPanel value="prompts" contentSlot={<PromptsSection scope={scope} enabled={record.enabled} />} />
              <DetailTabPanel value="activity" contentSlot={<ActivitySection scope={scope} />} />
              <ServerDialog
                key={record.updatedAt}
                open={isEditing}
                onOpenChange={setIsEditing}
                server={record}
                oauth={oauth}
              />
            </>
          }
        />
      }
    />
  );
}
