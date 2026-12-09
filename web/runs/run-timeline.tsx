import type { ReactElement, ReactNode } from 'react';
import { CollapsibleRow } from '@/components/collapsible-row';
import { List, ListRow } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Markdown } from '@/components/markdown';
import { Badge } from '@/components/ui/badge';
import { CodeBlock } from '@/components/ui/code';
import { File, FileText, GitBranch, Info, Sparkles, Zap } from '@/components/ui/icons';
import { JSON_INDENT } from '@/consts';
import { sentenceOf } from '@/lib/text';
import { useOpenRows } from '@/lib/use-open-rows';
import { SteerBubble } from '@/tasks/message-bubbles';
import { EntryType, EventKind, type TimelineEntry, type TimelineEvent, type ToolEntry, timelineOf } from './timeline';

/** What the timeline is given. */
export interface RunTimelineProps {
  /** The run's events, read and live. In any order; repeats are dropped. */
  events: readonly TimelineEvent[];
  /** Whether more may come, so a call with no result yet reads as still running rather than unanswered. */
  isLive: boolean;
}

/** The entries a task's story leaves out: the run's header already says its turns, usage and end. */
const UNSHOWN: ReadonlySet<TimelineEntry['type']> = new Set([
  EntryType.Turn,
  EntryType.Exchange,
  EntryType.Usage,
  EntryType.Done,
]);

/**
 * Shows JSON indented, and anything else as it is.
 *
 * @param text - A call's arguments or a tool's answer.
 * @returns The text to show.
 */
function prettyOf(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, JSON_INDENT);
  } catch {
    return text;
  }
}

/**
 * Says how a call stands.
 *
 * @param entry - The call.
 * @param isLive - Whether the run may still answer it.
 * @returns Its badge.
 */
function callBadge(entry: ToolEntry, isLive: boolean): ReactElement {
  if (entry.result === null) {
    return isLive ? <Badge variant="info-soft">Running</Badge> : <Badge variant="outline">No result</Badge>;
  }
  return entry.ok === false ? (
    <Badge variant="destructive-soft">Failed</Badge>
  ) : (
    <Badge variant="positive-soft">OK</Badge>
  );
}

/** One call: its arguments, its server's log lines and progress, the agent it ran, and what it answered. */
function ToolBody({ entry, isLive }: { entry: ToolEntry; isLive: boolean }) {
  return (
    <div className="grid gap-2">
      {entry.args === '' ? null : <CodeBlock title="Arguments" content={prettyOf(entry.args)} wrap maxHeight="sm" />}
      {entry.progress.length === 0 ? null : (
        <CodeBlock title="Progress" content={entry.progress.join('\n')} wrap maxHeight="sm" />
      )}
      {entry.nested.length === 0 ? null : <RunTimeline events={entry.nested} isLive={isLive} />}
      {entry.logs.length === 0 ? null : (
        <CodeBlock
          title="Server log"
          content={entry.logs.map((line) => `${line.level}: ${line.text}`).join('\n')}
          wrap
          maxHeight="sm"
        />
      )}
      {entry.result === null ? null : (
        <CodeBlock
          title={entry.ok === false ? 'Error' : 'Result'}
          content={prettyOf(entry.result)}
          wrap
          maxHeight="sm"
        />
      )}
    </div>
  );
}

/** One entry drawn as a folding row: what its line shows, and what it opens onto. */
interface FoldedRow {
  icon: ReactElement;
  title: ReactNode;
  description?: string | undefined;
  body?: ReactElement | undefined;
  badge?: ReactElement | undefined;
}

/**
 * Draws an entry that is a row of the run's working: a thought, a call, a note.
 *
 * @param entry - The entry; not output or input, which are drawn as the conversation.
 * @param isLive - Whether the run may still say more.
 * @returns The row's parts.
 */
function rowOf(entry: TimelineEntry, isLive: boolean): FoldedRow {
  switch (entry.type) {
    case EntryType.Thinking:
      return {
        icon: <Sparkles />,
        title: 'Thought',
        body: <Markdown content={entry.text} className="text-foreground/70" />,
      };
    case EntryType.Tool:
      return {
        icon: <Zap />,
        title: <span className="font-mono text-sm">{entry.name}</span>,
        body: <ToolBody entry={entry} isLive={isLive} />,
        badge: callBadge(entry, isLive),
      };
    case EntryType.Decision:
      return { icon: <GitBranch />, title: `Chose ${entry.text}` };
    case EntryType.Artifact:
      return { icon: <File />, title: entry.text, description: entry.uri ?? undefined };
    case EntryType.Log:
      return {
        icon: <FileText />,
        title: `${entry.name} logged`,
        body: <CodeBlock content={`${entry.level}: ${entry.text}`} wrap maxHeight="md" />,
      };
    case EntryType.Note:
      return {
        icon: <Info />,
        title: entry.kind === EventKind.Notice ? sentenceOf(entry.text) : `${sentenceOf(entry.kind)}: ${entry.text}`,
      };
    default:
      return { icon: <Info />, title: sentenceOf(entry.type) };
  }
}

/**
 * A run's working, as part of its task's conversation: what it wrote, drawn as the answer; what it was handed
 * mid-run; and its thoughts and tool calls as rows that open onto their detail and start closed.
 */
export function RunTimeline({ events, isLive }: RunTimelineProps) {
  const rows = useOpenRows<number>();
  const entries = timelineOf(events).filter((entry) => !UNSHOWN.has(entry.type));
  return (
    <div className="grid gap-3">
      {groupsOf(entries).map((group) => {
        const [first] = group;
        if (first?.type === EntryType.Output) {
          return <Markdown key={first.key} content={first.text} />;
        }
        if (first?.type === EntryType.Input) {
          return <SteerBubble key={first.key} text={first.text} />;
        }
        return (
          <List
            key={first?.key}
            label="Steps"
            contentSlot={group.map((entry) => {
              const row = rowOf(entry, isLive);
              const icon = <span className="flex size-4 shrink-0 text-foreground/60 [&>svg]:size-4">{row.icon}</span>;
              return (
                <ListRow key={entry.key} depth={0}>
                  {row.body === undefined ? (
                    <ListItem
                      leadingSlot={
                        <span className="flex items-center gap-2">
                          <span aria-hidden className="size-4 shrink-0" />
                          {icon}
                        </span>
                      }
                      title={row.title}
                      description={row.description}
                      meta={row.badge}
                    />
                  ) : (
                    <CollapsibleRow
                      open={rows.isOpen(entry.key)}
                      onOpenChange={(isOpen) => rows.setOpen(entry.key, isOpen)}
                      badgesSlot={icon}
                      title={row.title}
                      description={row.description}
                      meta={row.badge}
                      contentSlot={row.body}
                    />
                  )}
                </ListRow>
              );
            })}
          />
        );
      })}
    </div>
  );
}

/**
 * Splits the entries into what reads as conversation (each output and input on its own) and the runs of working
 * between them, which are drawn together as one list of rows.
 *
 * @param entries - The entries, in order.
 * @returns The groups, in order.
 */
function groupsOf(entries: readonly TimelineEntry[]): TimelineEntry[][] {
  const groups: TimelineEntry[][] = [];
  for (const entry of entries) {
    const isSpoken = entry.type === EntryType.Output || entry.type === EntryType.Input;
    const last = groups.at(-1);
    const lastIsSpoken = last?.[0]?.type === EntryType.Output || last?.[0]?.type === EntryType.Input;
    if (isSpoken || last === undefined || lastIsSpoken) {
      groups.push([entry]);
    } else {
      last.push(entry);
    }
  }
  return groups;
}
