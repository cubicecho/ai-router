import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import {
  DeleteServerDocument,
  RestartServerDocument,
  type ServerFieldsFragment,
  type ServerRuntimeFieldsFragment,
  type ServerState,
  TestServerDocument,
  UpdateServerDocument,
} from '@/__generated__/graphql';
import { ConfirmButton } from '@/components/confirm-button';
import { DialogLayout } from '@/components/dialog-layout';
import { ListItem } from '@/components/list-item';
import { LoadError } from '@/components/load-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { StatusBadge, type StatusLook } from '@/components/ui/status-badge';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/toast';
import { formatAgo, formatCount, joinStats } from '@/lib/format';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { testOutcome } from '@/lib/test-outcome';
import { SERVERS_QUERY_KEYS } from '@/servers/query-keys';
import { argsFromText, textFromArgs } from '@/servers/server-draft';
import { ServerTestResult } from '@/servers/server-test';
import { WORKSPACES_QUERY_KEYS } from '@/workspaces/query-keys';

/** How a server's state is drawn. */
const STATES = {
  stopped: { label: 'Stopped', variant: 'outline' },
  starting: { label: 'Starting', variant: 'info-soft' },
  running: { label: 'Running', variant: 'positive-soft' },
  error: { label: 'Error', variant: 'destructive-soft' },
} as const satisfies Record<ServerState, StatusLook>;

/** What a server's row is given. */
export interface ServerRowProps {
  server: ServerFieldsFragment;
  /** Opens the edit dialog on it. */
  onEdit: () => void;
}

/**
 * How a server is reached, in one line.
 *
 * @param server - The server.
 * @returns Its URL, its command line, or that the app serves it.
 */
export function reachOf(server: ServerFieldsFragment): string {
  if (server.kind === 'builtin') {
    return 'Served by the app: list_agents and run_agent';
  }
  if (server.kind === 'url') {
    return server.url ?? '';
  }
  return [server.command ?? '', ...argsFromText(textFromArgs(server.args))].join(' ');
}

/**
 * The names of a server's secrets, in one line.
 *
 * @param server - The server.
 * @returns Such as "Headers: Authorization", or null when it has none.
 */
function secretsOf(server: ServerFieldsFragment): string | null {
  if (server.kind === 'builtin') {
    return null;
  }
  const [label, names] = server.kind === 'url' ? ['Headers', server.headerNames] : ['Env', server.envNames];
  return names.length === 0 ? null : `${label}: ${names.join(', ')}`;
}

/**
 * What a server is doing, in one line: its pid and start while it runs, its tools and its calls.
 *
 * @param runtime - The server's runtime.
 * @returns Such as "pid 4242 · Started 3 minutes ago · 5 tools · 12 calls · Last call now".
 */
function runtimeOf(runtime: ServerRuntimeFieldsFragment): string {
  return joinStats(
    runtime.pid === null ? null : `pid ${runtime.pid}`,
    runtime.startedAt === null ? null : `Started ${formatAgo(runtime.startedAt)}`,
    formatCount(runtime.toolCount, 'tool'),
    formatCount(runtime.callCount, 'call'),
    runtime.lastCallAt === null ? null : `Last call ${formatAgo(runtime.lastCallAt)}`,
    runtime.handles === 0 ? null : formatCount(runtime.handles, 'open session'),
  );
}

/** How each kind is named on its row. */
const KIND_LABELS = { url: 'URL', command: 'Command', builtin: 'Built in' } as const satisfies Record<
  ServerFieldsFragment['kind'],
  string
>;

/**
 * One server: what it is doing, how it is reached, the names of its secrets, whether it is on, and a switch that turns
 * it on or off beside Try (its page), Test, Restart, Edit and Delete. Try and Restart wait while it is off. The built-in
 * server is read-only: its switch and Test alone, and a "Built in" badge.
 *
 * @param props - The server and its edit.
 * @returns The row, and the test's dialog.
 */
export function ServerRow({ server, onEdit }: ServerRowProps) {
  const invalidate = useInvalidate();
  const toast = useToast();
  const [isShowingTest, setIsShowingTest] = useState(false);
  const test = useMutation({
    mutationFn: async () => (await request(TestServerDocument, { id: server.id })).testServer,
    onSuccess: (answer) => {
      const { message, tone } = testOutcome(server.name, answer, answer.tools.length, 'tool');
      toast(message, tone);
    },
    // A failed request is said in the dialog, not a toast.
    meta: { quiet: true },
  });
  const restart = useMutation({
    mutationFn: async () => (await request(RestartServerDocument, { id: server.id })).restartServer,
    onSuccess: () => {
      toast(`${server.name} restarted: the next request that needs it starts it again`, 'positive');
      void invalidate(SERVERS_QUERY_KEYS.all);
    },
  });
  const turn = useMutation({
    mutationFn: (enabled: boolean) => request(UpdateServerDocument, { id: server.id, set: { enabled } }),
    onSuccess: (_answer, enabled) => {
      toast(enabled ? `${server.name} is on` : `${server.name} is off: no workspace offers its tools`, 'positive');
      void invalidate(SERVERS_QUERY_KEYS.all);
      void invalidate(WORKSPACES_QUERY_KEYS.all);
    },
  });
  const isEnabled = turn.isPending ? turn.variables : server.enabled;
  const remove = useMutation({
    mutationFn: () => request(DeleteServerDocument, { id: server.id }),
    meta: { success: 'Deleted' },
    onSuccess: () => void invalidate(SERVERS_QUERY_KEYS.all),
  });
  const runTest = () => {
    setIsShowingTest(true);
    test.mutate();
  };
  const { runtime } = server;
  const isBuiltin = server.kind === 'builtin';
  const isIdle = runtime.state === 'stopped' && runtime.lastError === null && runtime.handles === 0;
  const tested =
    test.data === undefined ? null : test.data.ok ? formatCount(test.data.tools.length, 'tool') : 'Test failed';

  return (
    <>
      <ListItem
        title={server.name}
        titleClassName="font-mono"
        meta={
          <>
            {isBuiltin ? <Badge variant="secondary">Built in</Badge> : null}
            <StatusBadge status={runtime.state} statuses={STATES} />
          </>
        }
        description={
          <span className="grid gap-0.5">
            <span>
              {joinStats(
                isEnabled ? null : 'Off',
                isBuiltin ? null : KIND_LABELS[server.kind],
                reachOf(server),
                secretsOf(server),
                server.isolation === 'handle' ? 'Per session' : null,
                server.keepWarm ? 'Kept warm' : null,
                tested,
              )}
            </span>
            <span>{runtimeOf(runtime)}</span>
            {runtime.lastError === null ? null : (
              <span className="line-clamp-2 break-all font-mono" title={runtime.lastError}>
                {`Last error: ${runtime.lastError}`}
              </span>
            )}
          </span>
        }
        actionSlot={
          <>
            <Switch
              checked={isEnabled}
              disabled={turn.isPending}
              aria-label={`${server.name} turned on`}
              onCheckedChange={(checked) => turn.mutate(checked)}
            />
            {isBuiltin ? (
              <Button variant="outline" size="sm" loading={test.isPending} onClick={runTest} content="Test" />
            ) : (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!isEnabled}
                  linkSlot={<Link to="/settings/servers/$id" params={{ id: server.id }} />}
                  content="Try"
                />
                <Button variant="outline" size="sm" loading={test.isPending} onClick={runTest} content="Test" />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isIdle || !isEnabled}
                  loading={restart.isPending}
                  onClick={() => restart.mutate()}
                  content="Restart"
                />
                <Button variant="outline" size="sm" onClick={onEdit} content="Edit" />
                <ConfirmButton
                  size="sm"
                  title={`Delete ${server.name}?`}
                  description="Every workspace that uses it loses its tools, and the app stops it if it is running."
                  loading={remove.isPending}
                  onConfirm={() => remove.mutate()}
                  content="Delete"
                />
              </>
            )}
          </>
        }
      />
      <DialogLayout
        open={isShowingTest}
        onOpenChange={setIsShowingTest}
        size="lg"
        title={`${server.name}'s tools`}
        description="What it listed when the app connected just now, as it is saved."
        loading={test.isPending}
        contentSlot={
          test.error === null ? (
            test.data === undefined ? null : (
              <ServerTestResult result={test.data} />
            )
          ) : (
            <LoadError error={test.error} what="the test" onRetry={runTest} />
          )
        }
        footerActionsSlot={(close) => (
          <>
            <Button variant="outline" onClick={runTest} loading={test.isPending} content="Test again" />
            <Button onClick={close} content="Done" />
          </>
        )}
      />
    </>
  );
}
