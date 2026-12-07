import type { WorkerFieldsFragment } from '@/__generated__/agent-router';
import { StatusBadge, type StatusLook } from '@/components/ui/status-badge';
import { WorkerStatus, workerStatusOf } from './shapes';

/** The badge each status wears: its words say it, and the colour repeats them. */
const WORKER_STATUSES = {
  [WorkerStatus.BuiltIn]: { variant: 'secondary', label: 'Built in' },
  [WorkerStatus.Off]: { variant: 'warning-soft', label: 'Turned off' },
  [WorkerStatus.NeverSeen]: { variant: 'warning-soft', label: 'Never connected' },
  [WorkerStatus.Online]: { variant: 'positive-soft', label: 'Online' },
  [WorkerStatus.Offline]: { variant: 'secondary', label: 'Offline' },
} as const satisfies Record<WorkerStatus, StatusLook>;

/** What the badge is given. */
export interface WorkerStatusBadgeProps {
  worker: Pick<WorkerFieldsFragment, 'name' | 'lastSeenAt' | 'online' | 'enabled'>;
}

/** Where a worker stands, as a badge. */
export function WorkerStatusBadge({ worker }: WorkerStatusBadgeProps) {
  return <StatusBadge status={workerStatusOf(worker)} statuses={WORKER_STATUSES} />;
}
