import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AddWorkspaceWorkerDocument, RemoveWorkspaceWorkerDocument } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { joinStats } from '@/lib/format';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { WORKSPACES_QUERY_KEYS } from '@/workspaces/query-keys';
import { offeredHarnesses } from '@/workspaces/settings/runner-options';
import type { SettingsChoices, SettingsWorkspace } from '@/workspaces/settings/types';

/** What the workers card is given. */
export interface WorkersCardProps {
  workspace: SettingsWorkspace;
  machines: SettingsChoices['machines'];
}

/** One switch's change. */
interface WorkerToggle {
  workerId: string;
  isOn: boolean;
}

/**
 * Which workers run the workspace's tasks: any that serves it while none is picked, only the picked ones once one is.
 * The Models card offers what the picked workers run.
 *
 * @param props - The workspace and every machine with its workers.
 * @returns The card.
 */
export function WorkersCard({ workspace, machines }: WorkersCardProps) {
  const invalidate = useInvalidate();
  const listed = new Set(workspace.workers.map((worker) => worker.id));
  const toggle = useMutation({
    mutationFn: async ({ workerId, isOn }: WorkerToggle) => {
      const variables = { workspaceId: workspace.id, workerId };
      await (isOn ? request(AddWorkspaceWorkerDocument, variables) : request(RemoveWorkspaceWorkerDocument, variables));
    },
    onSuccess: () => invalidate(WORKSPACES_QUERY_KEYS.all),
    meta: { success: 'Saved' },
  });
  const workers = machines.flatMap((machine) =>
    machine.workers.map((worker) => ({ ...worker, machine: machine.name })),
  );
  return (
    <CardLayout
      level={2}
      title="Workers"
      description={
        listed.size === 0
          ? 'Any worker: none is picked, so any worker that serves this workspace runs its tasks. Pick some to keep them to those, and to the models they run.'
          : 'Only the picked workers run its tasks, and the Models tab offers what they run. Switch them all off for any worker.'
      }
      emptySlot={
        <EmptyState
          compact
          title="No workers have dialled in yet."
          actionSlot={
            <Button variant="outline" size="sm" linkSlot={<Link to="/settings/machines" />} content="Start a worker" />
          }
        />
      }
      contentSlot={
        workers.length === 0 ? null : (
          <List
            label="Workers"
            contentSlot={workers.map((worker) => {
              const isOn =
                toggle.isPending && toggle.variables.workerId === worker.id
                  ? toggle.variables.isOn
                  : listed.has(worker.id);
              return (
                <ListItem
                  key={worker.id}
                  title={worker.name}
                  titleClassName="font-mono"
                  description={joinStats(
                    `On ${worker.machine}`,
                    offeredHarnesses(worker.harnesses)
                      .map((harness) => harness.name)
                      .join(', '),
                  )}
                  actionSlot={
                    <>
                      <Badge variant={worker.online ? 'positive-soft' : 'outline'}>
                        {worker.online ? 'Online' : 'Offline'}
                      </Badge>
                      <Switch
                        checked={isOn}
                        disabled={toggle.isPending}
                        aria-label={`Pick ${worker.name}`}
                        onCheckedChange={(checked) => toggle.mutate({ workerId: worker.id, isOn: checked })}
                      />
                    </>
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
