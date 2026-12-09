import type { RunsStatusEnum } from '@/__generated__/graphql';
import { Alert } from '@/components/ui/alert';
import { Check, CircleAlert, CircleQuestionMark, LoaderCircle, X } from '@/components/ui/icons';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge, type StatusLook } from '@/components/ui/status-badge';
import { MS_PER_SECOND } from '@/consts';
import { formatCompact, formatDuration, joinStats } from '@/lib/format';
import type { ConversationMessage } from '@/tasks/conversation';
import { StoredMessage } from '@/tasks/message-bubbles';
import { RunTimeline } from './run-timeline';
import { EntryType, eventOf, type StoredRunEvent, timelineOf, type UsageFigures, usageOf } from './timeline';

/** How each run status is drawn. */
const RUN_STATUS_LOOKS = {
  running: { label: 'Running', variant: 'info-soft', iconSlot: <LoaderCircle className="motion-safe:animate-spin" /> },
  completed: { label: 'Completed', variant: 'positive-soft', iconSlot: <Check /> },
  needs_you: { label: 'Asked you', variant: 'warning-soft', iconSlot: <CircleQuestionMark /> },
  failed: { label: 'Failed', variant: 'destructive-soft', iconSlot: <CircleAlert /> },
  cancelled: { label: 'Stopped', variant: 'outline', iconSlot: <X /> },
} as const satisfies Record<RunsStatusEnum, StatusLook>;

/** A run as the task page reads it. */
export interface RunOfTask {
  id: string;
  status: string;
  harness: string;
  model: string;
  workerName: string;
  /** ISO timestamp. */
  startedAt: string;
  /** ISO timestamp; null while it runs. */
  endedAt: string | null;
  error: string | null;
  /** What it spent, as its finish reported it. */
  usage: unknown;
}

/** What a run's part of the story is given. */
export interface RunSectionProps {
  run: RunOfTask;
  /** Its place among the task's runs, from 1. */
  number: number;
  /** Its events, read and live together, in order. */
  events: readonly StoredRunEvent[];
  /** The messages its finish stored: drawn only when it kept no events. */
  added: readonly ConversationMessage[];
  /** Epoch milliseconds, which a running run's time counts to. */
  now: number;
}

/**
 * What a run spent: as its finish said, else its latest usage event.
 *
 * @param run - The run.
 * @param events - Its events.
 * @returns The figures, or null when nothing said.
 */
function spentBy(run: RunOfTask, events: readonly StoredRunEvent[]): UsageFigures | null {
  const reported = usageOf(run.usage);
  if (reported !== null) {
    return reported;
  }
  const last = timelineOf(events.map(eventOf)).findLast((entry) => entry.type === EntryType.Usage);
  return last?.type === EntryType.Usage ? last.usage : null;
}

/**
 * One run of a task: a line saying what ran it, how long and at what cost, then what it did, live while it runs.
 */
export function RunSection({ run, number, events, added, now }: RunSectionProps) {
  const isLive = run.endedAt === null && run.status === 'running';
  const end = run.endedAt === null ? now : Date.parse(run.endedAt);
  const seconds = Math.max(0, Math.round((end - Date.parse(run.startedAt)) / MS_PER_SECOND));
  const spent = spentBy(run, events);
  const facts = joinStats(
    `Run ${number}`,
    `${run.harness} · ${run.model}`,
    run.workerName === '' ? null : `on ${run.workerName}`,
    formatDuration(seconds),
    spent === null ? null : `${formatCompact(spent.promptTokens)} in · ${formatCompact(spent.completionTokens)} out`,
  );
  return (
    <section aria-label={`Run ${number}`} className="grid gap-3 border-foreground/10 border-l-2 pl-4">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={run.status} statuses={RUN_STATUS_LOOKS} />
        <span className="text-foreground/60 text-xs tabular-nums">{facts}</span>
      </div>
      {events.length > 0 ? (
        <RunTimeline events={events.map(eventOf)} isLive={isLive} />
      ) : (
        added.map((message) => <StoredMessage key={message.id} message={message} />)
      )}
      {isLive && events.length === 0 ? (
        <span className="flex items-center gap-2 text-foreground/60 text-sm">
          <Spinner className="size-4" label="Starting" />
          Starting…
        </span>
      ) : null}
      {run.status !== 'failed' || run.error === null || run.error === '' ? null : (
        <Alert variant="destructive" title="The run failed" description={run.error} />
      )}
    </section>
  );
}
