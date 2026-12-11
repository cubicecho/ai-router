import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { DeleteServerDocument, type ServerFieldsFragment, TestServerDocument } from '@/__generated__/graphql';
import { ConfirmButton } from '@/components/confirm-button';
import { DialogLayout } from '@/components/dialog-layout';
import { ListItem } from '@/components/list-item';
import { LoadError } from '@/components/load-state';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { formatCount, joinStats } from '@/lib/format';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { testOutcome } from '@/lib/test-outcome';
import { SERVERS_QUERY_KEYS } from '@/servers/query-keys';
import { argsFromText, textFromArgs } from '@/servers/server-draft';
import { ServerTestResult } from '@/servers/server-test';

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
 * @returns Its URL, or its command line.
 */
export function reachOf(server: ServerFieldsFragment): string {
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
  const [label, names] = server.kind === 'url' ? ['Headers', server.headerNames] : ['Env', server.envNames];
  return names.length === 0 ? null : `${label}: ${names.join(', ')}`;
}

/**
 * One server: how it is reached, the names of its secrets, and Test, Edit and Delete.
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
  const remove = useMutation({
    mutationFn: () => request(DeleteServerDocument, { id: server.id }),
    meta: { success: 'Deleted' },
    onSuccess: () => void invalidate(SERVERS_QUERY_KEYS.all),
  });
  const runTest = () => {
    setIsShowingTest(true);
    test.mutate();
  };
  const tested =
    test.data === undefined ? null : test.data.ok ? formatCount(test.data.tools.length, 'tool') : 'Test failed';

  return (
    <>
      <ListItem
        title={server.name}
        titleClassName="font-mono"
        description={joinStats(
          server.kind === 'url' ? 'URL' : 'Command',
          reachOf(server),
          secretsOf(server),
          server.isolation === 'handle' ? 'Per session' : null,
          tested,
        )}
        actionSlot={
          <>
            <Button variant="outline" size="sm" loading={test.isPending} onClick={runTest} content="Test" />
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
