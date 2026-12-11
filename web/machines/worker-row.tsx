import type { MachinesQuery } from '@/__generated__/graphql';
import { ListItem } from '@/components/list-item';
import { Button } from '@/components/ui/button';
import { Monitor } from '@/components/ui/icons';
import { StatusBadge, type StatusLook } from '@/components/ui/status-badge';
import { formatAgo, formatCount, joinStats } from '@/lib/format';
import { harnessesOf, harnessText, localServersOf, workspacesOf } from '@/machines/worker-facts';
import { canAttach, terminalNameOf } from '@/terminal/attach-client';

/** One worker, as the Machines query answers it. */
export type MachineWorker = MachinesQuery['machines'][number]['workers'][number];

/** One running run, as the Machines query answers it. */
export type RunningRun = MachinesQuery['runs'][number];

/** How a worker's presence is drawn. */
const PRESENCE = {
  online: { label: 'Online', variant: 'positive-soft' },
  offline: { label: 'Offline', variant: 'outline' },
} as const satisfies Record<string, StatusLook>;

/** What a worker's row is given. */
export interface WorkerRowProps {
  worker: MachineWorker;
  /** The runs it is running now. */
  runs: readonly RunningRun[];
  /** The time ages are counted from, in epoch milliseconds. */
  now: number;
  /** Opens Attach on one of its runs: a `claude` run with its Claude Code open, or a running `opencode` one. */
  onAttach: (run: RunningRun) => void;
}

/**
 * The facts about a worker in one line: its version, the workspaces it serves, its limit, and when it was last seen.
 *
 * @param worker - The worker.
 * @param running - How many runs it is running.
 * @param now - The time ages are counted from.
 * @returns The line.
 */
function factsOf(worker: MachineWorker, running: number, now: number): string {
  const workspaces = workspacesOf(worker.workspaces);
  return joinStats(
    `v${worker.version}`,
    workspaces === null ? 'Any workspace' : `Workspaces: ${workspaces.join(', ') || 'none'}`,
    `${running} of ${formatCount(worker.maxConcurrentRuns, 'run')}`,
    !worker.online && worker.lastSeenAt !== null ? `Seen ${formatAgo(worker.lastSeenAt, now)}` : null,
  );
}

/**
 * One worker: online or not, its facts, its harnesses and their models, its own MCP servers, and the tasks it is
 * running, with Attach on each one whose terminal it reaches.
 *
 * @param props - The worker, its runs, the time, and what Attach does.
 * @returns The row.
 */
export function WorkerRow({ worker, runs, now, onAttach }: WorkerRowProps) {
  const harnesses = harnessesOf(worker.harnesses);
  const localServers = localServersOf(worker.localServers);
  return (
    <ListItem
      title={worker.name}
      titleClassName="font-mono"
      meta={<StatusBadge status={worker.online ? 'online' : 'offline'} statuses={PRESENCE} />}
      description={
        <span className="grid gap-0.5">
          <span>{factsOf(worker, runs.length, now)}</span>
          <span>
            {harnesses.length === 0 ? 'No harnesses' : harnesses.map((harness) => harnessText(harness)).join(' · ')}
          </span>
          {localServers.length === 0 ? null : <span>{`Its own servers: ${localServers.join(', ')}`}</span>}
          {runs.map((run) => {
            const title = run.task?.title ?? 'a task';
            const where = run.task?.workspace ? ` in ${run.task.workspace.name}` : '';
            return (
              <span key={run.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-foreground">
                <span>{`Running “${title}”${where} on ${run.harness} (${run.model})`}</span>
                {canAttach(run) ? (
                  <Button
                    size="xs"
                    variant="outline"
                    iconSlot={<Monitor />}
                    content="Attach"
                    aria-label={`Attach to “${title}”`}
                    hint={`Open its ${terminalNameOf(run.harness)} terminal, live, to watch and type into.`}
                    onClick={() => onAttach(run)}
                  />
                ) : null}
              </span>
            );
          })}
        </span>
      }
    />
  );
}
