import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { DeleteProviderDocument, ProviderDocument } from '@/__generated__/llm-router';
import { ConfirmButton } from '@/components/confirm-button';
import { DetailTabBar, DetailTabPanel, DetailTabs, useDetailTab } from '@/components/detail-tabs';
import { EmptyState } from '@/components/empty-state';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { PageTitle } from '@/components/page-title';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Section } from '@/components/section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { ArrowLeft, KeyRound, Pencil, RefreshCw } from '@/components/ui/icons';
import { forgetDeleted, invalidateAfterDelete } from '@/lib/deleted-record';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { stringRecordOf } from '@/lib/json';
import { ApiKeyDialog } from '@/models/api-key-dialog';
import { ModelsSection } from '@/models/models-section';
import { ProviderDialog } from '@/models/provider-dialog';
import { useProviderModels } from '@/models/provider-models';
import { llmKeys, PROVIDER_CHANGE_KEYS } from '@/models/query-keys';
import { PROVIDER_TABS, type ProviderTab } from '@/models/tabs';
import { useUsageReport } from '@/models/usage-report';
import { UsageSection } from '@/models/usage-section';

/** What each tab is called. */
const TAB_LABELS = {
  overview: 'Overview',
  models: 'Models',
  usage: 'Usage',
} as const satisfies Record<ProviderTab, string>;

/**
 * What a provider lists now, with a Refresh that skips the router's short cache. Asked for only once its tab is open.
 *
 * @param props - The provider's id.
 * @returns The models section.
 */
function ProviderModels({ providerId }: { providerId: string }) {
  // A ref, not state: Refresh refetches in the same click, before a render could hand the query a new function.
  const refresh = useRef(false);
  const invalidate = useInvalidate();
  const models = useProviderModels(providerId, () => refresh.current);
  return (
    <ModelsSection
      query={models}
      listing={models.data?.providerModels}
      description="What it serves now, from its own model list, each by the id a client asks for."
      emptyTitle="It lists no models."
      actionSlot={
        <Button
          variant="outline"
          size="sm"
          iconSlot={<RefreshCw />}
          loading={models.isFetching}
          onClick={async () => {
            refresh.current = true;
            await models.refetch();
            refresh.current = false;
            // Every workspace's listing is built from its members'.
            void invalidate(llmKeys.workspaces);
          }}
          content="Refresh"
        />
      }
    />
  );
}

/**
 * What a provider has answered through llm-router. Asked for only once its tab is open.
 *
 * @param props - The provider's name, which the report names it by.
 * @returns The usage section.
 */
function ProviderUsage({ name }: { name: string }) {
  const usage = useUsageReport();
  return (
    <UsageSection
      query={usage}
      summary={usage.data?.usageReport.providers.find((entry) => entry.name === name)}
      description="Calls it answered through llm-router, and the tokens it reported for them."
    />
  );
}

/** One provider, in tabs: where it is and its key, what it serves now, and what it has been asked for. */
export function ProviderRoute() {
  const { providerId } = useParams({ from: '/app/llm-router/providers/$providerId' });
  const navigate = useNavigate({ from: '/llm-router/providers/$providerId' });
  const queryClient = useQueryClient();
  const [isEditing, setIsEditing] = useState(false);
  const [isSettingKey, setIsSettingKey] = useState(false);
  const provider = useQuery({
    queryKey: llmKeys.provider(providerId),
    queryFn: () => request('llm-router', ProviderDocument, { id: providerId }),
  });
  const remove = useMutation({
    mutationFn: () => request('llm-router', DeleteProviderDocument, { id: providerId }),
    onSuccess: async () => {
      // Its counts go with it.
      void invalidateAfterDelete(queryClient, llmKeys.provider(providerId), [...PROVIDER_CHANGE_KEYS, llmKeys.usage]);
      await navigate({ to: '/llm-router/providers' });
      forgetDeleted(queryClient, llmKeys.provider(providerId));
    },
  });
  const record = provider.data?.provider ?? undefined;
  const { tab, showTab } = useDetailTab(PROVIDER_TABS);
  const back = (
    <Button
      variant="outline"
      size="sm"
      iconSlot={<ArrowLeft />}
      linkSlot={<Link to="/llm-router/providers" />}
      content="Providers"
    />
  );

  if (record === undefined) {
    return (
      <PageLayout
        title="Provider"
        backSlot={back}
        width="page"
        loading={provider.isPending}
        contentSlot={
          <LoadState
            query={provider}
            what="this provider"
            record={record}
            notFoundLabel="Provider not found"
            level={2}
          />
        }
      />
    );
  }

  const headers = Object.entries(stringRecordOf(record.headers));
  return (
    <DetailTabs
      value={tab}
      onValueChange={showTab}
      contentSlot={
        <PageLayout
          title={
            <PageTitle
              title={record.displayName ?? record.name}
              badgesSlot={
                <>
                  {record.apiKeySet ? <Badge variant="positive-soft">Key set</Badge> : null}
                  {record.enabled ? null : <Badge variant="outline">Off</Badge>}
                </>
              }
            />
          }
          description={record.description === '' || record.description === null ? undefined : record.description}
          backSlot={back}
          width="page"
          actionSlot={
            <>
              <Button variant="outline" iconSlot={<Pencil />} onClick={() => setIsEditing(true)} content="Edit" />
              <ConfirmButton
                title={`Delete ${record.name}?`}
                description="Its models stop being served, it leaves every workspace and pool, and its usage counts go with it."
                requireText={record.name}
                loading={remove.isPending}
                onConfirm={() => remove.mutate()}
                content="Delete"
              />
            </>
          }
          headerBarSlot={<DetailTabBar tabs={PROVIDER_TABS} labels={TAB_LABELS} label="Provider" />}
          contentSlot={
            <>
              <DetailTabPanel
                value="overview"
                contentSlot={
                  <>
                    <PropertyList
                      contentSlot={
                        <>
                          <PropertyRow
                            label="Name"
                            value={record.name}
                            valueClassName="font-mono"
                            hint="Clients name its models as name/model."
                            actionSlot={<CopyButton value={record.name} label="Copy name" />}
                          />
                          <PropertyRow
                            label="Base URL"
                            value={record.baseUrl}
                            valueClassName="font-mono break-all"
                            actionSlot={<CopyButton value={record.baseUrl} label="Copy base URL" />}
                          />
                          <PropertyRow label="Takes calls" value={record.enabled ? 'Yes' : 'No'} />
                          <PropertyRow
                            label="API key"
                            value={
                              record.apiKeySet ? (
                                <Badge variant="positive-soft">Set</Badge>
                              ) : (
                                <Badge variant="outline">None</Badge>
                              )
                            }
                            hint="Kept by llm-router and never shown again."
                            actionSlot={
                              <Button
                                variant="outline"
                                size="sm"
                                iconSlot={<KeyRound />}
                                onClick={() => setIsSettingKey(true)}
                                content={record.apiKeySet ? 'Change' : 'Set'}
                              />
                            }
                          />
                        </>
                      }
                    />
                    <Section
                      title="Headers"
                      description="Sent with every call to it, beside the key."
                      contentSlot={
                        headers.length === 0 ? (
                          <EmptyState compact title="No extra headers." />
                        ) : (
                          <PropertyList
                            contentSlot={headers.map(([name, value]) => (
                              <PropertyRow
                                key={name}
                                label={name}
                                labelClassName="font-mono"
                                value={value}
                                valueClassName="font-mono break-all"
                              />
                            ))}
                          />
                        )
                      }
                    />
                  </>
                }
              />
              <DetailTabPanel value="models" contentSlot={<ProviderModels providerId={record.id} />} />
              <DetailTabPanel value="usage" contentSlot={<ProviderUsage name={record.name} />} />
              {/* Mounted only while open, so each opening starts from the provider as it is now. */}
              {isEditing ? <ProviderDialog open onOpenChange={setIsEditing} provider={record} /> : null}
              {isSettingKey ? <ApiKeyDialog open onOpenChange={setIsSettingKey} provider={record} /> : null}
            </>
          }
        />
      }
    />
  );
}
