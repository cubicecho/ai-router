import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { type ProviderFieldsFragment, ProviderModelsDocument, ProvidersDocument } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { LoadState } from '@/components/load-state';
import { Button } from '@/components/ui/button';
import { Plug, Plus, RefreshCw } from '@/components/ui/icons';
import { formatCount } from '@/lib/format';
import { request } from '@/lib/gql';
import { matchesSearch } from '@/lib/search';
import { ProviderDialog } from '@/providers/provider-dialog';
import { ProviderRow } from '@/providers/provider-row';
import { PROVIDERS_QUERY_KEYS } from '@/providers/query-keys';
import { ListSearchBar, useListSearch } from '@/shell/list-search';
import { SettingsTabLayout } from '@/shell/settings-tab-layout';
import { UsageCard } from '@/usage/usage-card';

/** Which dialog is open: none, a new provider, or one provider by id. */
type Editing = { kind: 'none' } | { kind: 'new' } | { kind: 'edit'; provider: ProviderFieldsFragment };

/**
 * The model providers: search, add, edit, test and delete, each one's models on `/v1` or why they are left out, and what
 * `/v1` answered per model.
 */
export function ProvidersRoute() {
  const queryClient = useQueryClient();
  const providers = useQuery({ queryKey: PROVIDERS_QUERY_KEYS.list, queryFn: () => request(ProvidersDocument) });
  const modelLists = useQuery({
    queryKey: PROVIDERS_QUERY_KEYS.models,
    queryFn: ({ signal }) => request(ProviderModelsDocument, { refresh: false }, signal),
  });
  const refreshModels = useMutation({
    mutationFn: () => request(ProviderModelsDocument, { refresh: true }),
    onSuccess: (answer) => queryClient.setQueryData(PROVIDERS_QUERY_KEYS.models, answer),
  });
  const listOf = (id: string) => modelLists.data?.providerModels.find((list) => list.provider.id === id);
  const [editing, setEditing] = useState<Editing>({ kind: 'none' });
  const rows = providers.data?.providers ?? [];
  const search = useListSearch();
  const shown = rows.filter((provider) => matchesSearch(search.query, [provider.name, provider.baseUrl]));
  const add = (
    <Button variant="info" iconSlot={<Plus />} onClick={() => setEditing({ kind: 'new' })} content="New provider" />
  );
  return (
    <SettingsTabLayout
      description="OpenAI-compatible model servers. Every model of theirs is on the app's /v1, and agent-core runners run on them."
      actionSlot={
        rows.length > 0 ? (
          <>
            <Button
              variant="outline"
              iconSlot={<RefreshCw />}
              loading={refreshModels.isPending}
              onClick={() => refreshModels.mutate()}
              content="Ask for models"
            />
            {add}
          </>
        ) : undefined
      }
      contentSlot={
        <>
          <LoadState
            query={providers}
            what="the providers"
            count={rows.length}
            emptySlot={
              <EmptyState
                title="No providers yet"
                iconSlot={<Plug />}
                description="Add one to give your workspaces models: a URL such as http://ollama.lan:11434/v1, and a key if it needs one."
                actionSlot={add}
              />
            }
          />
          {rows.length > 0 ? (
            <ListSearchBar
              label="Search providers"
              search={search}
              status={`${shown.length} of ${formatCount(rows.length, 'provider')}`}
            />
          ) : null}
          {rows.length > 0 ? (
            <CardLayout
              level={2}
              title="All providers"
              emptySlot={<EmptyState compact title={`No providers match “${search.query}”.`} />}
              contentSlot={
                shown.length === 0 ? null : (
                  <List
                    label="Providers"
                    contentSlot={shown.map((provider) => (
                      <ProviderRow
                        key={provider.id}
                        provider={provider}
                        modelList={listOf(provider.id)}
                        onEdit={() => setEditing({ kind: 'edit', provider })}
                      />
                    ))}
                  />
                )
              }
            />
          ) : null}
          {rows.length > 0 ? <UsageCard /> : null}
          {editing.kind === 'none' ? null : (
            <ProviderDialog
              key={editing.kind === 'edit' ? editing.provider.id : 'new'}
              open
              onOpenChange={(open) => {
                if (!open) {
                  setEditing({ kind: 'none' });
                }
              }}
              provider={editing.kind === 'edit' ? editing.provider : null}
            />
          )}
        </>
      }
    />
  );
}
