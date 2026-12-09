import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { type ProviderFieldsFragment, ProvidersDocument } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { Button } from '@/components/ui/button';
import { Plug, Plus } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { ProviderDialog } from '@/providers/provider-dialog';
import { ProviderRow } from '@/providers/provider-row';
import { PROVIDERS_QUERY_KEYS } from '@/providers/query-keys';

/** Which dialog is open: none, a new provider, or one provider by id. */
type Editing = { kind: 'none' } | { kind: 'new' } | { kind: 'edit'; provider: ProviderFieldsFragment };

/** The model providers: add, edit, test and delete. */
export function ProvidersRoute() {
  const providers = useQuery({ queryKey: PROVIDERS_QUERY_KEYS.list, queryFn: () => request(ProvidersDocument) });
  const [editing, setEditing] = useState<Editing>({ kind: 'none' });
  const rows = providers.data?.providers ?? [];
  const add = (
    <Button variant="info" iconSlot={<Plus />} onClick={() => setEditing({ kind: 'new' })} content="New provider" />
  );
  return (
    <PageLayout
      width="page"
      title="Providers"
      description="OpenAI-compatible model servers. A space offers some of their models on its /v1, and agent-core runners use them."
      actionSlot={rows.length > 0 ? add : undefined}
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
                description="Add one to give your spaces models: a URL such as http://ollama.lan:11434/v1, and a key if it needs one."
                actionSlot={add}
              />
            }
          />
          {rows.length > 0 ? (
            <CardLayout
              level={2}
              title="All providers"
              contentSlot={
                <List
                  label="Providers"
                  contentSlot={rows.map((provider) => (
                    <ProviderRow
                      key={provider.id}
                      provider={provider}
                      onEdit={() => setEditing({ kind: 'edit', provider })}
                    />
                  ))}
                />
              }
            />
          ) : null}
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
