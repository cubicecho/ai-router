import { useMutation } from '@tanstack/react-query';
import { AddSpaceWorkerDocument, RemoveSpaceWorkerDocument } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { joinStats } from '@/lib/format';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { SPACES_QUERY_KEYS } from '@/spaces/query-keys';
import { offeredHarnesses } from '@/spaces/settings/runner-options';
import type { SettingsChoices, SettingsSpace } from '@/spaces/settings/types';

/** What the workers card is given. */
export interface WorkersCardProps {
  space: SettingsSpace;
  machines: SettingsChoices['machines'];
}

/** One switch's change. */
interface WorkerToggle {
  workerId: string;
  isOn: boolean;
}

/**
 * Which workers run the space's tasks: any that serves it while none is picked, only the picked ones once one is.
 * The Models card offers what the picked workers run.
 *
 * @param props - The space and every machine with its workers.
 * @returns The card.
 */
export function WorkersCard({ space, machines }: WorkersCardProps) {
  const invalidate = useInvalidate();
  const listed = new Set(space.workers.map((worker) => worker.id));
  const toggle = useMutation({
    mutationFn: async ({ workerId, isOn }: WorkerToggle) => {
      const variables = { spaceId: space.id, workerId };
      await (isOn ? request(AddSpaceWorkerDocument, variables) : request(RemoveSpaceWorkerDocument, variables));
    },
    onSuccess: () => void invalidate(SPACES_QUERY_KEYS.all),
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
          ? 'Any worker: none is picked, so any worker that serves this space runs its tasks. Pick some to keep them to those, and to the models they run.'
          : 'Only the picked workers run its tasks, and the models below are what they run. Untick them all for any worker.'
      }
      emptySlot={
        <EmptyState compact title="No workers have dialled in yet. The Machines page says how to start one." />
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
                  leadingSlot={
                    <Checkbox
                      checked={isOn}
                      disabled={toggle.isPending}
                      aria-label={`Pick ${worker.name}`}
                      onCheckedChange={(checked) => toggle.mutate({ workerId: worker.id, isOn: checked === true })}
                    />
                  }
                  actionSlot={
                    <Badge variant={worker.online ? 'positive-soft' : 'outline'}>
                      {worker.online ? 'Online' : 'Offline'}
                    </Badge>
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
