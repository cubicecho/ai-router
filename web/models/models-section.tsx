import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { Alert } from '@/components/ui/alert';
import { CopyButton } from '@/components/ui/copy-button';
import type { SlotNode } from '@/lib/utils';

/** A model listing, as the section reads it. */
export interface ModelListing {
  /** Each model by the id a client asks for: `<provider>/<model id at the provider>`. */
  models: readonly { id: string }[];
  /** Each provider whose listing failed, so it adds nothing. */
  skipped: readonly { provider: string; error: string }[];
}

/** What the models section is given. */
export interface ModelsSectionProps {
  /** The listing query: the section draws its loading and failed states, then its rows. */
  query: { isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  /** The listing, once it has landed. */
  listing: ModelListing | undefined;
  /** One line on where the listing comes from. */
  description: string;
  /** What the body says when the listing holds no models and skipped no provider. */
  emptyTitle: string;
  /** The header's far end: a Refresh button. */
  actionSlot?: SlotNode;
}

/**
 * The models a provider or a workspace serves now, each by the id a client asks for, with any provider that could
 * not be listed. Untitled: it is a Models tab's whole pane, and the tab names it.
 */
export function ModelsSection({ query, listing, description, emptyTitle, actionSlot }: ModelsSectionProps) {
  const models = listing?.models ?? [];
  const skipped = listing?.skipped ?? [];
  return (
    <CardLayout
      level={2}
      description={description}
      actionSlot={actionSlot}
      contentSlot={
        <>
          <LoadState
            compact
            query={query}
            what="its models"
            count={models.length + skipped.length}
            rows={3}
            emptySlot={<EmptyState compact title={emptyTitle} />}
          />
          {skipped.map((failure) => (
            <Alert
              key={failure.provider}
              variant="warning"
              title={`Could not list ${failure.provider}'s models`}
              description={failure.error}
            />
          ))}
          {models.length > 0 ? (
            <List
              label="Models"
              contentSlot={models.map((model) => (
                <ListItem
                  key={model.id}
                  title={model.id}
                  titleClassName="font-mono"
                  actionSlot={<CopyButton value={model.id} label={`Copy ${model.id}`} />}
                />
              ))}
            />
          ) : null}
        </>
      }
    />
  );
}
