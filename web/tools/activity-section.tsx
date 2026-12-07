import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { CallVia, type McpActivityFieldsFragment } from '@/__generated__/mcp-router';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { DialogLayout } from '@/components/dialog-layout';
import { EmptyState } from '@/components/empty-state';
import { LoadState } from '@/components/load-state';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CodeBlock } from '@/components/ui/code';
import { RefreshCw } from '@/components/ui/icons';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TOOLS_LIST_DEFAULTS } from '@/defaults';
import { formatCount, formatDateTime } from '@/lib/format';
import { useInvalidate } from '@/lib/invalidate';
import { type CapabilityScope, clearActivity, fetchActivity } from './capability-scope';
import { PLACEHOLDER_ROWS } from './field-rows';
import { mcpKeys } from './query-keys';
import { prettyJson } from './shapes';

/** Where each call came in, as people read it. */
const VIA_LABELS: Readonly<Record<CallVia, string>> = {
  [CallVia.Direct]: 'Its own endpoint',
  [CallVia.Aggregate]: 'A gathered endpoint',
  [CallVia.Ui]: 'Tried here',
};

/**
 * Says whether a call worked.
 *
 * @param props - The call.
 * @returns A badge, with the error under it when it failed.
 */
function ResultCell({ entry }: { entry: McpActivityFieldsFragment }) {
  if (entry.ok) {
    return <Badge variant="positive-soft">OK</Badge>;
  }
  return (
    <span className="grid gap-1">
      <Badge variant="destructive-soft">Failed</Badge>
      {entry.error === null ? null : <span className="text-foreground/70">{entry.error}</span>}
    </span>
  );
}

/** What the activity section is given. */
export interface ActivitySectionProps {
  scope: CapabilityScope;
}

/**
 * The calls recorded for a server or a workspace since mcp-router started: when, what, where from, how long and
 * whether it failed, each opening onto what was sent and answered. Untitled: its tab names it.
 */
export function ActivitySection({ scope }: ActivitySectionProps) {
  const invalidate = useInvalidate();
  const [open, setOpen] = useState<McpActivityFieldsFragment | null>(null);
  const activity = useQuery({ queryKey: mcpKeys.scopeActivity(scope), queryFn: () => fetchActivity(scope) });
  const clear = useMutation({
    mutationFn: () => clearActivity(scope),
    onSuccess: () => invalidate(mcpKeys.scopeActivity(scope)),
  });
  const rows = activity.data ?? [];

  return (
    <CardLayout
      level={2}
      description={`The latest ${TOOLS_LIST_DEFAULTS.recentCalls} calls, kept in mcp-router's memory until it restarts.`}
      actionSlot={
        <>
          <Button
            variant="outline"
            size="sm"
            iconSlot={<RefreshCw />}
            loading={activity.isFetching}
            onClick={() => void activity.refetch()}
            content="Refresh"
          />
          {rows.length > 0 ? (
            <ConfirmButton
              size="sm"
              title="Clear the activity?"
              description="Every call recorded here is forgotten. It can't be brought back."
              confirmLabel="Clear"
              onConfirm={() => clear.mutate()}
              content="Clear"
            />
          ) : null}
        </>
      }
      contentSlot={
        <>
          <LoadState
            compact
            query={activity}
            what="its activity"
            count={rows.length}
            rows={PLACEHOLDER_ROWS}
            emptySlot={<EmptyState compact title="No calls yet." />}
          />
          {rows.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Call</TableHead>
                  <TableHead>From</TableHead>
                  <TableHead className="text-right">Took</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>
                    <span className="sr-only">Details</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="whitespace-nowrap text-xs">{formatDateTime(entry.at)}</TableCell>
                    <TableCell className="font-mono text-xs">
                      <span className="grid gap-0.5">
                        {entry.target ?? entry.method}
                        {entry.target === null ? null : <span className="text-foreground/60">{entry.method}</span>}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs">{VIA_LABELS[entry.via]}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {formatCount(Math.round(entry.durationMs))} ms
                    </TableCell>
                    <TableCell className="text-xs">
                      <ResultCell entry={entry} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="xs" onClick={() => setOpen(entry)} content="Details" />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : null}
          {open === null ? null : (
            <CallDialog entry={open} onOpenChange={(isOpen) => (isOpen ? undefined : setOpen(null))} />
          )}
        </>
      }
    />
  );
}

/** What the call dialog is given. */
interface CallDialogProps {
  entry: McpActivityFieldsFragment;
  onOpenChange: (open: boolean) => void;
}

/**
 * One recorded call: what was sent and what came back.
 *
 * @param props - The call, and how to close.
 * @returns The dialog.
 */
function CallDialog({ entry, onOpenChange }: CallDialogProps) {
  const sent = prettyJson(entry.params ?? null);
  const answered = prettyJson(entry.result ?? null);
  return (
    <DialogLayout
      open
      onOpenChange={onOpenChange}
      title={entry.target ?? entry.method}
      description={`${entry.method}, ${formatDateTime(entry.at)}`}
      size="lg"
      contentSlot={
        <>
          <PropertyList
            contentSlot={
              <>
                <PropertyRow label="From" value={VIA_LABELS[entry.via]} />
                <PropertyRow label="Took" value={`${formatCount(Math.round(entry.durationMs))} ms`} />
                <PropertyRow label="Result" value={<ResultCell entry={entry} />} />
              </>
            }
          />
          <CodeBlock title="What was sent" language="json" content={sent} wrap maxHeight="md" />
          <CodeBlock title="What came back" language="json" content={answered} wrap maxHeight="lg" />
        </>
      }
      footerActionsSlot={(close) => <Button variant="outline" onClick={close} content="Close" />}
    />
  );
}
