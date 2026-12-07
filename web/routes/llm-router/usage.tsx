import { useMutation, useQuery } from '@tanstack/react-query';
import { ResetUsageDocument, RouterStatusDocument } from '@/__generated__/llm-router';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { EmptyState } from '@/components/empty-state';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { formatCount, formatDuration } from '@/lib/format';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/models/invalidate';
import { llmKeys } from '@/models/query-keys';
import { useUsageReport } from '@/models/usage-report';
import { CountsTable } from '@/models/usage-section';

/** How often the router's status is read again while it is shown. */
const STATUS_REFRESH_MS = 30_000;

/** What llm-router has been asked for, by provider and by workspace, its own status, and the reset. */
export function UsageRoute() {
  const invalidate = useInvalidate();
  const usage = useUsageReport();
  const status = useQuery({
    queryKey: llmKeys.status,
    queryFn: () => request('llm-router', RouterStatusDocument),
    refetchInterval: STATUS_REFRESH_MS,
  });
  const reset = useMutation({
    mutationFn: () => request('llm-router', ResetUsageDocument),
    onSuccess: () => invalidate(llmKeys.usage),
  });
  const report = usage.data?.usageReport;
  const providers = report?.providers ?? [];
  const workspaces = report?.workspaces ?? [];
  const router = status.data?.routerStatus;

  return (
    <PageLayout
      width="page"
      title="Usage"
      description="Calls and tokens counted from each provider's own numbers, all-time."
      actionSlot={
        <ConfirmButton
          title="Reset every usage count?"
          description="Every call and token count goes back to zero, for every provider, workspace and day. This cannot be undone."
          confirmLabel="Reset usage"
          requireText="reset"
          loading={reset.isPending}
          onConfirm={() => reset.mutate()}
          content="Reset usage"
        />
      }
      contentSlot={
        <>
          <CardLayout
            level={2}
            title="By provider"
            description="Calls each provider answered, through any endpoint."
            contentSlot={
              <>
                <LoadState
                  compact
                  query={usage}
                  what="the usage"
                  count={providers.length}
                  emptySlot={<EmptyState compact title="No provider has been called yet." />}
                />
                {providers.length > 0 ? (
                  <CountsTable label="Provider" rows={providers.map((entry) => ({ ...entry, label: entry.name }))} />
                ) : null}
              </>
            }
          />
          <CardLayout
            level={2}
            title="By workspace"
            description="Calls answered through each workspace's endpoint, by its slug."
            contentSlot={
              <>
                <LoadState
                  compact
                  query={usage}
                  what="the usage"
                  count={workspaces.length}
                  emptySlot={<EmptyState compact title="Nothing has been called through a workspace yet." />}
                />
                {workspaces.length > 0 ? (
                  <CountsTable label="Workspace" rows={workspaces.map((entry) => ({ ...entry, label: entry.name }))} />
                ) : null}
              </>
            }
          />
          <CardLayout
            level={2}
            title="llm-router"
            contentSlot={
              <>
                <LoadState
                  compact
                  query={status}
                  what="llm-router's status"
                  record={router}
                  notFoundLabel="No status"
                  level={3}
                />
                {router === undefined ? null : (
                  <PropertyList
                    contentSlot={
                      <>
                        <PropertyRow label="Version" value={router.version} valueClassName="font-mono" />
                        <PropertyRow label="Up for" value={formatDuration(router.uptimeSeconds)} />
                        <PropertyRow label="Providers" value={formatCount(router.providerCount)} />
                        <PropertyRow label="Workspaces" value={formatCount(router.workspaceCount)} />
                      </>
                    }
                  />
                )}
              </>
            }
          />
        </>
      }
    />
  );
}
