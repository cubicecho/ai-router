import { CardLayout } from '@/components/card-layout';
import { LoadState } from '@/components/load-state';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { USAGE_CARD_DEFAULTS } from '@/defaults';
import { formatCount } from '@/lib/format';
import { usageOfWorkspace } from '@/usage/totals';
import { useUsageReport } from '@/usage/use-usage-report';

/** What the workspace's usage card is given. */
export interface WorkspaceUsageCardProps {
  workspaceId: string;
}

/**
 * What `/v1` answered for one workspace's runs (and apps on `/v1/w/<slug>`) over the last days.
 *
 * @param props - The workspace.
 * @returns The card.
 */
export function WorkspaceUsageCard({ workspaceId }: WorkspaceUsageCardProps) {
  const report = useUsageReport();
  const rows = report.data?.usageReport;
  const total = usageOfWorkspace(rows ?? [], workspaceId);
  return (
    <CardLayout
      level={2}
      title="Usage"
      description={`Model calls its runs made in the last ${USAGE_CARD_DEFAULTS.days} days, and the tokens their providers reported.`}
      contentSlot={
        <>
          <LoadState query={report} what="the usage" count={rows === undefined ? 0 : 1} />
          {rows === undefined ? null : (
            <PropertyList
              contentSlot={[
                <PropertyRow key="calls" label="Calls" value={formatCount(total.requests)} />,
                <PropertyRow key="input" label="Input tokens" value={formatCount(total.inputTokens)} />,
                <PropertyRow key="output" label="Output tokens" value={formatCount(total.outputTokens)} />,
              ]}
            />
          )}
        </>
      }
    />
  );
}
