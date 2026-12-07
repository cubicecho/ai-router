import type { UsageSummaryFieldsFragment } from '@/__generated__/llm-router';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { LoadState } from '@/components/load-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatCount } from '@/lib/format';

/** How many of the latest days the table shows. */
const RECENT_DAYS = 14;

/** One row of counts: a label, then calls and tokens. */
export interface CountsRow {
  label: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
}

/** What the counts table is given. */
export interface CountsTableProps {
  /** What the first column is called. */
  label: string;
  /** The rows, in the order shown. */
  rows: readonly CountsRow[];
}

/** One table of counts: a label column, then calls and tokens in and out. */
export function CountsTable({ label, rows }: CountsTableProps) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{label}</TableHead>
          <TableHead className="text-right">Calls</TableHead>
          <TableHead className="text-right">Tokens in</TableHead>
          <TableHead className="text-right">Tokens out</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.label}>
            <TableCell className="font-mono text-xs">{row.label}</TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(row.requests)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(row.inputTokens)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(row.outputTokens)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** What the usage section is given. */
export interface UsageSectionProps {
  /** The usage report query: the section draws its loading and failed states. */
  query: { isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  /** The provider's or workspace's counts; undefined while loading, or when nothing has been called yet. */
  summary: UsageSummaryFieldsFragment | undefined;
  /** One line on whose calls these are. */
  description: string;
}

/**
 * Calls and tokens: in all, by model, and by day for the last two weeks. Untitled: its Usage tab names it.
 *
 * @remarks The totals are all-time, so they can be more than the days add up to: the router keeps a day's own counts
 * only for a while.
 */
export function UsageSection({ query, summary, description }: UsageSectionProps) {
  const models: CountsRow[] = (summary?.models ?? []).map((model) => ({
    ...model,
    label: `${model.provider}/${model.upstreamId}`,
  }));
  const days: CountsRow[] = (summary?.days ?? []).slice(0, RECENT_DAYS).map((day) => ({ ...day, label: day.day }));
  return (
    <CardLayout
      level={2}
      description={description}
      contentSlot={
        <>
          <LoadState
            compact
            query={query}
            what="its usage"
            count={summary === undefined ? 0 : 1}
            emptySlot={<EmptyState compact title="Nothing called yet." />}
          />
          {summary === undefined ? null : (
            <div className="grid gap-4">
              <CountsTable label="Model" rows={[{ ...summary, label: 'All models' }, ...models]} />
              {days.length > 0 ? <CountsTable label="Day (UTC)" rows={days} /> : null}
            </div>
          )}
        </>
      }
    />
  );
}
