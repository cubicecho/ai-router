import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState } from 'react';
import { MachinesDocument } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { LoadState } from '@/components/load-state';
import { CodeBlock } from '@/components/ui/code';
import { CopyButton } from '@/components/ui/copy-button';
import { MS_PER_SECOND } from '@/consts';
import { MACHINES_PAGE_DEFAULTS } from '@/defaults';
import { formatCount, joinStats } from '@/lib/format';
import { request } from '@/lib/gql';
import { matchesSearch } from '@/lib/search';
import { useNow } from '@/lib/use-now';
import { type AttachedRun, takeoverOf } from '@/machines/attached-run';
import { MACHINES_QUERY_KEYS } from '@/machines/query-keys';
import { workerCommandsFor } from '@/machines/worker-facts';
import { WorkerRow } from '@/machines/worker-row';
import { ListSearchBar, useListSearch } from '@/shell/list-search';
import { SettingsTabLayout } from '@/shell/settings-tab-layout';

// xterm is only needed once someone attaches.
const TerminalDialog = lazy(() =>
  import('@/terminal/terminal-dialog').then((module) => ({ default: module.TerminalDialog })),
);

/** How to start a worker, for the page with none. */
function StartAWorker() {
  const commands = workerCommandsFor(window.location.origin);
  return (
    <CardLayout
      level={2}
      title="No workers yet"
      description="A worker is a program on one of your machines: it dials in to this app, claims your workspaces' tasks and runs them. Start one and it shows up here, grouped under its machine."
      contentSlot={
        <>
          <CodeBlock
            title="From an ai-router checkout (Node 22 or later)"
            language="sh"
            content={commands.checkout}
            wrap
            actionSlot={<CopyButton value={commands.checkout} label="Copy the command" />}
          />
          <CodeBlock
            title="In Docker, one container per worker"
            language="sh"
            content={commands.docker}
            actionSlot={<CopyButton value={commands.docker} label="Copy the Docker command" />}
          />
          <p className="text-foreground/70 text-sm">
            AI_ROUTER_URL is this app's address as the worker's machine reaches it. Set WORKER_WORKSPACES to serve some
            workspaces only, and WORKER_MAX_RUNS for more than one run at a time. On the app, set AI_ROUTER_PUBLIC_URL
            to the same address, since runs call its /v1 and /mcp/w/&lt;workspace&gt; there. A worker offers Claude Code
            and opencode when they are on its PATH; WORKER_ENABLE_CLAUDE=0 or WORKER_ENABLE_OPENCODE=0 turns one off.
          </p>
        </>
      }
    />
  );
}

/** The machines and their workers, asked for again every few seconds, with Attach on their runs' terminals. */
export function MachinesRoute() {
  const machines = useQuery({
    queryKey: MACHINES_QUERY_KEYS.all,
    queryFn: () => request(MachinesDocument),
    refetchInterval: MACHINES_PAGE_DEFAULTS.pollSeconds * MS_PER_SECOND,
  });
  const rows = machines.data?.machines ?? [];
  const search = useListSearch();
  const shown = rows.filter((machine) =>
    matchesSearch(search.query, [machine.name, ...machine.workers.map((worker) => worker.name)]),
  );
  const runs = machines.data?.runs ?? [];
  const now = useNow(rows.length > 0);
  // Held, not read from the poll: the dialog stays open after its run ends.
  const [attached, setAttached] = useState<AttachedRun | null>(null);
  const takenOverBy = attached === null ? undefined : takeoverOf(attached, runs);
  useEffect(() => {
    if (takenOverBy !== undefined) {
      setAttached((held) => (held === null ? null : { ...held, runId: takenOverBy }));
    }
  }, [takenOverBy]);
  return (
    <SettingsTabLayout
      description="The computers your workers run on, each with its workers: online or not, what they serve, and what they are running."
      contentSlot={
        <>
          <LoadState query={machines} what="the machines" count={rows.length} emptySlot={<StartAWorker />} />
          {rows.length > 0 ? (
            <ListSearchBar
              label="Search machines and workers"
              search={search}
              status={`${shown.length} of ${formatCount(rows.length, 'machine')}`}
            />
          ) : null}
          {rows.length > 0 && shown.length === 0 ? (
            <EmptyState compact title={`No machines or workers match “${search.query}”.`} />
          ) : null}
          {shown.map((machine) => {
            const online = machine.workers.filter((worker) => worker.online).length;
            return (
              <CardLayout
                key={machine.id}
                level={2}
                title={machine.name}
                titleClassName="font-mono"
                description={joinStats(formatCount(machine.workers.length, 'worker'), `${online} online`)}
                contentSlot={
                  <List
                    label={`Workers on ${machine.name}`}
                    contentSlot={machine.workers.map((worker) => (
                      <WorkerRow
                        key={worker.id}
                        worker={worker}
                        runs={runs.filter((run) => run.workerId === worker.id)}
                        now={now}
                        onAttach={(run) =>
                          setAttached({ runId: run.id, harness: run.harness, taskId: run.task?.id ?? null })
                        }
                      />
                    ))}
                  />
                }
              />
            );
          })}
          {attached === null ? null : (
            <Suspense fallback={null}>
              <TerminalDialog
                runId={attached.runId}
                harness={attached.harness}
                open
                onOpenChange={(isOpen) => {
                  if (!isOpen) {
                    setAttached(null);
                  }
                }}
              />
            </Suspense>
          )}
        </>
      }
    />
  );
}
