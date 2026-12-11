import { useMutation } from '@tanstack/react-query';
import { ResetUsageDocument } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { EmptyState } from '@/components/empty-state';
import { LoadState } from '@/components/load-state';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { USAGE_CARD_DEFAULTS } from '@/defaults';
import { formatCount } from '@/lib/format';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { USAGE_QUERY_KEYS } from '@/usage/query-keys';
import { usageByModel } from '@/usage/totals';
import { useUsageReport } from '@/usage/use-usage-report';

/**
 * What `/v1` answered per provider and model over the last days, with a reset.
 *
 * @returns The card.
 */
export function UsageCard() {
  const report = useUsageReport();
  const invalidate = useInvalidate();
  const reset = useMutation({
    mutationFn: () => request(ResetUsageDocument, { providerId: null, workspaceId: null }),
    onSuccess: () => invalidate(USAGE_QUERY_KEYS.all),
    meta: { success: 'Usage reset' },
  });
  const models = usageByModel(report.data?.usageReport ?? []);
  return (
    <CardLayout
      level={2}
      title="Usage"
      description={`Calls /v1 answered in the last ${USAGE_CARD_DEFAULTS.days} days, and the tokens each provider reported for them.`}
      contentSlot={
        <>
          <LoadState
            query={report}
            what="the usage"
            count={models.length}
            emptySlot={<EmptyState compact title={`No calls in the last ${USAGE_CARD_DEFAULTS.days} days.`} />}
          />
          {models.length > 0 ? (
            <Table>
              <TableCaption className="sr-only">Usage per provider and model</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Model</TableHead>
                  <TableHead className="text-right">Calls</TableHead>
                  <TableHead className="text-right">Input tokens</TableHead>
                  <TableHead className="text-right">Output tokens</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {models.map((row) => (
                  <TableRow key={`${row.providerName}/${row.model}`}>
                    <TableHead className="wrap-anywhere">{`${row.providerName}/${row.model}`}</TableHead>
                    <TableCell className="text-right">{formatCount(row.requests)}</TableCell>
                    <TableCell className="text-right">{formatCount(row.inputTokens)}</TableCell>
                    <TableCell className="text-right">{formatCount(row.outputTokens)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : null}
        </>
      }
      footerActionsSlot={
        models.length > 0 ? (
          <ConfirmButton
            title="Reset the usage?"
            description="Every count of calls and tokens is deleted, for every provider and workspace. It cannot be undone."
            confirmLabel="Reset"
            loading={reset.isPending}
            onConfirm={() => reset.mutate()}
            content="Reset usage"
          />
        ) : undefined
      }
    />
  );
}
