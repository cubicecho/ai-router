import type { TasksStatusEnum } from '@/__generated__/graphql';
import { Check, CircleAlert, CircleQuestionMark, Clock, LoaderCircle, Pause, X } from '@/components/ui/icons';
import { StatusBadge, type StatusLook } from '@/components/ui/status-badge';

/** How each task status is drawn: its word, its colour, and an icon so the colour is not all that says it. */
const TASK_STATUS_LOOKS = {
  queued: { label: 'Queued', variant: 'secondary', iconSlot: <Clock /> },
  running: { label: 'Running', variant: 'info-soft', iconSlot: <LoaderCircle className="motion-safe:animate-spin" /> },
  needs_you: { label: 'Needs you', variant: 'warning-soft', iconSlot: <CircleQuestionMark /> },
  idle: { label: 'Idle', variant: 'outline', iconSlot: <Pause /> },
  done: { label: 'Done', variant: 'positive-soft', iconSlot: <Check /> },
  failed: { label: 'Failed', variant: 'destructive-soft', iconSlot: <CircleAlert /> },
  cancelled: { label: 'Cancelled', variant: 'outline', iconSlot: <X /> },
} as const satisfies Record<TasksStatusEnum, StatusLook>;

/** A task's status as a badge. */
export function TaskStatusBadge({ status }: { status: string }) {
  return <StatusBadge status={status} statuses={TASK_STATUS_LOOKS} />;
}
