import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  DeleteProviderDocument,
  type ProviderFieldsFragment,
  ProviderModelsDocument,
  ProvidersDocument,
} from '@/__generated__/agent-router';
import { ProviderDialog } from '@/agents/provider-dialog';
import { MODEL_CHOICES_KEY } from '@/agents/query-keys';
import { CardLayout } from '@/components/card-layout';
import { CollapsibleRow } from '@/components/collapsible-row';
import { ConfirmButton } from '@/components/confirm-button';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { RowMeta } from '@/components/row-meta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { Pencil, Plus, Server } from '@/components/ui/icons';
import { formatCount } from '@/lib/format';
import { request } from '@/lib/gql';
import { useOpenRows } from '@/lib/use-open-rows';

/** What a provider's models are given. */
interface ProviderModelsProps {
  providerId: string;
  providerName: string;
}

/**
 * The models one provider lists at its /models, each as an agent names it. The list is read for every provider at
 * once, when the first row opens, and agent-router asks each provider at most once a minute.
 */
function ProviderModels({ providerId, providerName }: ProviderModelsProps) {
  const listings = useQuery({
    queryKey: ['agent-router', 'providers', 'models'],
    queryFn: () => request('agent-router', ProviderModelsDocument),
  });
  const models = listings.data?.providers.find((provider) => provider.id === providerId)?.models ?? [];
  return (
    <div className="grid gap-3">
      <LoadState
        compact
        query={listings}
        what="its models"
        count={models.length}
        rows={2}
        emptySlot={
          <EmptyState
            compact
            title={`${providerName} lists no models, or can't be reached from agent-router right now.`}
          />
        }
      />
      {models.length > 0 ? (
        <List
          label={`${providerName}'s models`}
          contentSlot={models.map((model) => (
            <ListItem
              key={model.id}
              title={model.ref}
              titleClassName="font-mono"
              meta={
                <RowMeta
                  facts={[
                    model.contextLength === null ? null : `${formatCount(model.contextLength)} tokens of context`,
                  ]}
                />
              }
              actionSlot={<CopyButton value={model.ref} label={`Copy ${model.ref}`} />}
            />
          ))}
        />
      ) : null}
    </div>
  );
}

/** The model servers agent-router's agents call, each with its address, whether it has a key, and its models. */
export function ProvidersRoute() {
  const queryClient = useQueryClient();
  const [isAdding, setIsAdding] = useState(false);
  const [changing, setChanging] = useState<ProviderFieldsFragment | null>(null);
  const openRows = useOpenRows<string>();
  const providers = useQuery({
    queryKey: ['agent-router', 'providers'],
    queryFn: () => request('agent-router', ProvidersDocument),
  });
  const remove = useMutation({
    mutationFn: (name: string) => request('agent-router', DeleteProviderDocument, { name }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['agent-router', 'providers'] });
      void queryClient.invalidateQueries({ queryKey: MODEL_CHOICES_KEY });
    },
  });
  const rows = [...(providers.data?.providers ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const add = (
    <Button variant="positive" iconSlot={<Plus />} onClick={() => setIsAdding(true)} content="New provider" />
  );

  return (
    <PageLayout
      width="page"
      title="Providers"
      description="agent-router's own model servers. An agent names a model as <provider>/<model>, and a worker on the standard loop calls it through agent-router."
      actionSlot={rows.length > 0 ? add : undefined}
      contentSlot={
        <>
          <LoadState
            query={providers}
            what="the providers"
            count={rows.length}
            emptySlot={
              <EmptyState
                iconSlot={<Server />}
                title="No providers yet"
                description="Add Ollama, llama.cpp, OpenAI or any other server that speaks OpenAI's API."
                actionSlot={add}
              />
            }
          />
          {rows.length > 0 ? (
            <CardLayout
              level={2}
              title="All providers"
              description="Open one for the models it lists."
              contentSlot={
                <List
                  label="Providers"
                  contentSlot={rows.map((provider) => (
                    <CollapsibleRow
                      key={provider.id}
                      open={openRows.isOpen(provider.id)}
                      onOpenChange={(next) => openRows.setOpen(provider.id, next)}
                      title={<span className="font-mono">{provider.name}</span>}
                      description={provider.baseUrl}
                      meta={
                        <RowMeta
                          badgesSlot={
                            provider.apiKeySet ? (
                              <Badge variant="positive-soft">Key set</Badge>
                            ) : (
                              <Badge variant="secondary">No key</Badge>
                            )
                          }
                        />
                      }
                      actionSlot={
                        <>
                          <Button
                            variant="outline"
                            size="icon-sm"
                            aria-label={`Change ${provider.name}`}
                            iconSlot={<Pencil />}
                            onClick={() => setChanging(provider)}
                          />
                          <ConfirmButton
                            size="sm"
                            title={`Delete ${provider.name}?`}
                            description="Agents naming its models stop running from their next request, and its key is forgotten."
                            requireText={provider.name}
                            loading={remove.isPending && remove.variables === provider.name}
                            onConfirm={() => remove.mutate(provider.name)}
                            content="Delete"
                          />
                        </>
                      }
                      contentSlot={<ProviderModels providerId={provider.id} providerName={provider.name} />}
                    />
                  ))}
                />
              }
            />
          ) : null}
          <ProviderDialog open={isAdding} onOpenChange={setIsAdding} provider={null} />
          {changing === null ? null : (
            <ProviderDialog
              key={changing.id}
              open
              onOpenChange={(open) => setChanging(open ? changing : null)}
              provider={changing}
            />
          )}
        </>
      }
    />
  );
}
