import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ClearServerActivityDocument,
  ServerActivityDocument,
  type ServerActivityFieldsFragment,
} from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { EmptyState } from '@/components/empty-state';
import { FilterBar } from '@/components/filter-bar';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { Alert } from '@/components/ui/alert';
import { CodeBlock } from '@/components/ui/code';
import { SegmentedButton, SegmentedGroup } from '@/components/ui/segmented';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { StatusBadge, type StatusLook } from '@/components/ui/status-badge';
import { useToast } from '@/components/ui/toast';
import { MS_PER_SECOND } from '@/consts';
import { SERVER_ACTIVITY_DEFAULTS } from '@/defaults';
import { formatAgo, formatCount, formatDateTime, joinStats } from '@/lib/format';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import {
  ACTIVITY_METHODS,
  type ActivityFilter,
  ActivityOutcome,
  activityVariables,
  EVERY_METHOD,
  isActivityFiltered,
  methodChoiceOf,
  NO_ACTIVITY_FILTER,
} from '@/servers/activity-filter';
import { SERVERS_QUERY_KEYS } from '@/servers/query-keys';
import { formatJson } from '@/servers/schema-form';

/** One recorded call, as the tab reads it. */
type Entry = ServerActivityFieldsFragment;

/** An entry's outcome as a badge, in words as well as colour. */
const OUTCOMES = {
  worked: { label: 'Worked', variant: 'positive-soft' },
  failed: { label: 'Failed', variant: 'destructive-soft' },
} as const satisfies Record<string, StatusLook>;

/** The outcome filter's pills. */
const OUTCOME_LABELS: Readonly<Record<ActivityOutcome, string>> = Object.freeze({
  all: 'All',
  worked: 'Worked',
  failed: 'Failed',
});

/**
 * Says where a call came from.
 *
 * @param entry - The call.
 * @returns Its workspace's door, or that it was a try.
 */
function viaOf({ via, workspace }: Entry): string {
  return via === 'try' ? 'Tried by hand' : `Through /mcp/w/${workspace ?? '?'}`;
}

/**
 * Writes a recorded value for reading: JSON indented, or a value cut short as it was kept.
 *
 * @param value - The value.
 * @returns The text.
 */
function textOf(value: unknown): string {
  return typeof value === 'string' ? value : formatJson(value);
}

/**
 * One call in full: what the server was asked, and what it answered or why it failed.
 *
 * @param props - The call.
 * @returns The card.
 */
function ActivityEntryView({ entry }: { entry: Entry }) {
  return (
    <CardLayout
      level={3}
      title={`${entry.method} ${entry.target}`}
      titleClassName="font-mono"
      description={joinStats(formatDateTime(entry.at), viaOf(entry), `${entry.durationMs} ms`)}
      contentSlot={
        <div className="grid gap-4">
          {entry.error === null ? null : <Alert variant="destructive" title="It failed" description={entry.error} />}
          <CodeBlock content={textOf(entry.params)} maxHeight="md" title="Request" language="json" />
          {entry.result === null ? null : (
            <CodeBlock content={textOf(entry.result)} maxHeight="lg" title="Response" language="json" />
          )}
        </div>
      }
    />
  );
}

/**
 * A server's newest calls, newest first and refreshed on a clock: filtered by method and outcome, the picked one
 * shown in full under the list, and a Clear that forgets them.
 *
 * @param props - The server.
 * @returns The tab's body.
 */
export function ServerActivity({ serverId }: { serverId: string }) {
  const [filter, setFilter] = useState<ActivityFilter>(NO_ACTIVITY_FILTER);
  const [pickedId, setPickedId] = useState<number | null>(null);
  const toast = useToast();
  const invalidate = useInvalidate();
  const activity = useQuery({
    queryKey: [...SERVERS_QUERY_KEYS.activity(serverId), filter],
    queryFn: () => request(ServerActivityDocument, { id: serverId, ...activityVariables(filter) }),
    refetchInterval: SERVER_ACTIVITY_DEFAULTS.pollSeconds * MS_PER_SECOND,
  });
  const clear = useMutation({
    mutationFn: async () => (await request(ClearServerActivityDocument, { id: serverId })).clearServerActivity,
    onSuccess: (count) => {
      toast(`Cleared ${formatCount(count, 'call')}`, 'positive');
      setPickedId(null);
      void invalidate(SERVERS_QUERY_KEYS.activity(serverId));
    },
  });
  const entries = activity.data?.server?.activity ?? [];
  const picked = entries.find(({ id }) => id === pickedId);
  const isFiltered = isActivityFiltered(filter);

  return (
    <div className="grid gap-4">
      <p className="text-foreground/70 text-sm">
        The server's newest calls through a workspace's door and tries by hand, kept in memory until the app restarts.
      </p>
      <FilterBar
        contentSlot={
          <>
            <Select
              value={filter.method}
              onValueChange={(value) => setFilter({ ...filter, method: methodChoiceOf(value) })}
            >
              <SelectTrigger aria-label="Method" className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={EVERY_METHOD}>Every method</SelectItem>
                {ACTIVITY_METHODS.map((method) => (
                  <SelectItem key={method} value={method}>
                    {method}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <SegmentedGroup
              aria-label="Outcome"
              value={filter.outcome}
              onValueChange={(outcome: ActivityOutcome) => setFilter({ ...filter, outcome })}
            >
              {Object.values(ActivityOutcome).map((outcome) => (
                <SegmentedButton key={outcome} value={outcome}>
                  {OUTCOME_LABELS[outcome]}
                </SegmentedButton>
              ))}
            </SegmentedGroup>
          </>
        }
        status={isFiltered ? formatCount(entries.length, 'call') : undefined}
        isFiltered={isFiltered}
        onClear={() => setFilter(NO_ACTIVITY_FILTER)}
        actionSlot={
          <ConfirmButton
            size="sm"
            content="Clear"
            title="Clear this server's activity?"
            description="Every call recorded so far is forgotten. Calls from now on are recorded again."
            confirmLabel="Clear"
            loading={clear.isPending}
            onConfirm={() => clear.mutate()}
          />
        }
      />
      <LoadState
        query={activity}
        what="the activity"
        count={entries.length}
        emptySlot={
          <EmptyState
            compact
            title={
              isFiltered ? 'No calls match the filters.' : 'No calls yet. Calls through the door and tries show here.'
            }
          />
        }
      />
      {entries.length === 0 ? null : (
        <List
          label="Calls"
          className="max-h-96 overflow-y-auto"
          contentSlot={entries.map((entry) => (
            <ListItem
              key={entry.id}
              title={entry.target}
              titleClassName="font-mono"
              description={joinStats(entry.method, viaOf(entry), `${entry.durationMs} ms`, formatAgo(entry.at))}
              meta={<StatusBadge status={entry.ok ? 'worked' : 'failed'} statuses={OUTCOMES} />}
              selected={entry.id === pickedId}
              onClick={() => setPickedId(entry.id === pickedId ? null : entry.id)}
            />
          ))}
        />
      )}
      {picked === undefined ? null : <ActivityEntryView entry={picked} />}
    </div>
  );
}
