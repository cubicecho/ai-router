import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  DeleteWorkerDocument,
  RotateWorkerKeyDocument,
  SetWorkerEnabledDocument,
  WorkersDocument,
  type WorkersQuery,
} from '@/__generated__/agent-router';
import { MODEL_CHOICES_KEY } from '@/agents/query-keys';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { Button } from '@/components/ui/button';
import { Plus } from '@/components/ui/icons';
import { formatAgo, formatCount, formatDate, joinStats } from '@/lib/format';
import { request } from '@/lib/gql';
import { useNow } from '@/runs/use-runs';
import { isLocalWorker, localFirst, workerModelsOf } from '@/workers/shapes';
import { WorkerCommand } from '@/workers/worker-command';
import { WorkerDialog } from '@/workers/worker-dialog';
import { WorkerKeyDialog } from '@/workers/worker-key-dialog';
import { WorkerProvidersDialog } from '@/workers/worker-providers-dialog';
import { WorkerStatusBadge } from '@/workers/worker-status-badge';

/** One row of the workers list, as its query answers it. */
type WorkerRow = WorkersQuery['workers'][number];

/** A key just rotated, shown once. */
interface Rotated {
  name: string;
  secret: string;
}

/**
 * Says what a worker is: agent-router itself, or when it was made.
 *
 * @param worker - The row.
 * @returns Such as "Made Nov 25, 2026".
 */
function madeOf(worker: WorkerRow): string {
  return isLocalWorker(worker)
    ? 'Inside agent-router, with no MCP servers of its own.'
    : `Made ${formatDate(worker.createdAt)}`;
}

/**
 * A worker's line: the models it may run, the workspaces pinned to it, the machine and version it said, when it last dialled in, its servers, its
 * key's start, and how it was made. In one line, since so many facts at the row's far end leave its name no room.
 *
 * @param worker - The row.
 * @param now - The time ages are counted from, in milliseconds since the epoch.
 * @returns The row's description, what matters most first.
 */
function descriptionOf(worker: WorkerRow, now: number): string {
  return joinStats(
    workerModelsOf(worker),
    worker.workspacesAggregate.count === 0
      ? null
      : `Pinned by ${formatCount(worker.workspacesAggregate.count, 'workspace', 'workspaces')}`,
    worker.localServers.length === 0 ? null : `Local servers: ${worker.localServers.join(', ')}`,
    worker.host,
    worker.version === null ? null : `v${worker.version}`,
    worker.lastSeenAt === null ? null : `Seen ${formatAgo(worker.lastSeenAt, now)}`,
    worker.keyPrefix === null ? null : `${worker.keyPrefix}…`,
    madeOf(worker),
  );
}

/**
 * What deleting a worker would do, naming the workspaces that stop it.
 *
 * @param worker - The row.
 * @returns The confirm's description.
 */
function deleteDescriptionOf(worker: WorkerRow): string {
  const names = worker.workspaces.flatMap((row) => row.workspace?.name ?? []).sort();
  const [first] = names;
  if (first === undefined) {
    return 'Its key stops working at once. The runs it ran stay, naming no worker.';
  }
  const { count } = worker.workspacesAggregate;
  if (count === 1) {
    return `${first} is pinned to it. Take it out of that workspace first, or the delete is refused.`;
  }
  const unnamed = count - names.length;
  const all = unnamed > 0 ? `${names.join(', ')} and ${unnamed} more` : names.join(', ');
  return `${all} are pinned to it. Take it out of them first, or the delete is refused.`;
}

/** Every worker, `local` first: where agents' loops run, and the MCP servers they reach there. */
export function WorkersRoute() {
  const queryClient = useQueryClient();
  const [isCreating, setIsCreating] = useState(false);
  // The worker whose providers are open, by id, so the dialog reads its row as it changes.
  const [givingTo, setGivingTo] = useState<string | null>(null);
  const [rotated, setRotated] = useState<Rotated | null>(null);
  const workers = useQuery({
    queryKey: ['agent-router', 'workers'],
    queryFn: () => request('agent-router', WorkersDocument),
  });
  // A workspace's page lists its workers' rows too.
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['agent-router', 'workers'] });
    void queryClient.invalidateQueries({ queryKey: ['agent-router', 'workspaces'] });
  };
  const rotate = useMutation({
    mutationFn: (id: string) => request('agent-router', RotateWorkerKeyDocument, { id }),
    onSuccess: ({ rotateWorkerKey }) => {
      setRotated({ name: rotateWorkerKey.worker.name, secret: rotateWorkerKey.secret });
      invalidate();
    },
  });
  // A worker a workspace runs on is refused with a message naming the workspace, which the app's toast shows.
  const setEnabled = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      request('agent-router', SetWorkerEnabledDocument, { id, enabled }),
    onSuccess: () => {
      invalidate();
      void queryClient.invalidateQueries({ queryKey: MODEL_CHOICES_KEY });
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => request('agent-router', DeleteWorkerDocument, { id }),
    onSuccess: invalidate,
  });
  const rows = localFirst(workers.data?.workers ?? []);
  const givingWorker = rows.find((worker) => worker.id === givingTo);
  const hasRemote = rows.some((worker) => isLocalWorker(worker) === false);
  // Ticks so each worker's "Seen … ago" keeps up.
  const now = useNow(true);
  const create = (
    <Button variant="positive" iconSlot={<Plus />} onClick={() => setIsCreating(true)} content="New worker" />
  );

  return (
    <PageLayout
      width="page"
      title="Workers"
      description="Where agents' loops run: inside agent-router, or on another machine that connects with a worker key and brings its own MCP servers. A run goes to a worker that offers its agent's model."
      actionSlot={hasRemote ? create : undefined}
      contentSlot={
        <>
          <LoadState query={workers} what="the workers" count={rows.length} />
          {rows.length > 0 ? (
            <CardLayout
              level={2}
              title="All workers"
              contentSlot={
                <List
                  label="Workers"
                  contentSlot={rows.map((worker) => (
                    <ListItem
                      key={worker.id}
                      title={worker.name}
                      titleClassName="font-mono"
                      description={descriptionOf(worker, now)}
                      meta={<WorkerStatusBadge worker={worker} />}
                      actionSlot={
                        <>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setGivingTo(worker.id)}
                            content="Providers"
                          />
                          {worker.enabled ? (
                            <ConfirmButton
                              size="sm"
                              title={`Turn ${worker.name} off?`}
                              description="It takes no new run: each goes to another worker that offers its model, or is refused when none can. Runs already going carry on, and its pins and providers stay."
                              confirmLabel="Turn off"
                              loading={setEnabled.isPending && setEnabled.variables?.id === worker.id}
                              onConfirm={() => setEnabled.mutate({ id: worker.id, enabled: false })}
                              content="Turn off"
                            />
                          ) : (
                            <Button
                              variant="positive-outline"
                              size="sm"
                              loading={setEnabled.isPending && setEnabled.variables?.id === worker.id}
                              onClick={() => setEnabled.mutate({ id: worker.id, enabled: true })}
                              content="Turn on"
                            />
                          )}
                          {isLocalWorker(worker) ? null : (
                            <>
                              <ConfirmButton
                                size="sm"
                                title={`Rotate ${worker.name}'s key?`}
                                description="Its current key stops working at once, so the worker is refused until it is restarted with the new one."
                                confirmLabel="Rotate key"
                                loading={rotate.isPending && rotate.variables === worker.id}
                                onConfirm={() => rotate.mutate(worker.id)}
                                content="Rotate key"
                              />
                              <ConfirmButton
                                size="sm"
                                title={`Delete ${worker.name}?`}
                                description={deleteDescriptionOf(worker)}
                                confirmLabel="Delete worker"
                                loading={remove.isPending && remove.variables === worker.id}
                                onConfirm={() => remove.mutate(worker.id)}
                                content="Delete"
                              />
                            </>
                          )}
                        </>
                      }
                    />
                  ))}
                />
              }
            />
          ) : null}
          {workers.isSuccess && hasRemote === false ? (
            <CardLayout
              level={2}
              title="Run agents on another machine"
              contentSlot={
                <>
                  <EmptyState
                    compact
                    title="No other workers yet. Make one to get its key, then start it where its agents should run."
                    actionSlot={create}
                  />
                  <WorkerCommand />
                </>
              }
            />
          ) : null}
          <WorkerDialog open={isCreating} onOpenChange={setIsCreating} />
          {givingWorker === undefined ? null : (
            <WorkerProvidersDialog
              key={givingWorker.id}
              open
              onOpenChange={(open) => setGivingTo(open ? givingWorker.id : null)}
              worker={givingWorker}
            />
          )}
          {rotated === null ? null : (
            <WorkerKeyDialog
              open
              onOpenChange={(open) => setRotated(open ? rotated : null)}
              workerName={rotated.name}
              secret={rotated.secret}
            />
          )}
        </>
      }
    />
  );
}
