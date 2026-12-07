import { StatusBadge, type StatusLook } from '@/components/ui/status-badge';
import { sentenceOf } from '@/lib/text';
import { RUN_STATUS_LABELS, RunStatus, statusOf } from './shapes';

/** The badge each status wears: its words say it, and the colour repeats them. */
const RUN_STATUSES = {
  [RunStatus.Running]: { label: RUN_STATUS_LABELS.running, variant: 'info-soft' },
  [RunStatus.Waiting]: { label: RUN_STATUS_LABELS.waiting, variant: 'warning-soft' },
  [RunStatus.Completed]: { label: RUN_STATUS_LABELS.completed, variant: 'positive-soft' },
  [RunStatus.Failed]: { label: RUN_STATUS_LABELS.failed, variant: 'destructive-soft' },
  [RunStatus.Cancelled]: { label: RUN_STATUS_LABELS.cancelled, variant: 'secondary' },
  [RunStatus.Expired]: { label: RUN_STATUS_LABELS.expired, variant: 'secondary' },
} as const satisfies Record<RunStatus, StatusLook>;

/** What the badge is given. */
export interface RunStatusBadgeProps {
  /** The run's status as stored. One the UI doesn't know yet is drawn plain, with a capital. */
  status: string;
}

/** A run's status, as a badge whose word says it and whose colour repeats it. */
export function RunStatusBadge({ status }: RunStatusBadgeProps) {
  return <StatusBadge status={statusOf(status) ?? sentenceOf(status)} statuses={RUN_STATUSES} />;
}
