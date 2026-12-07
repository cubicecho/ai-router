import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { RowMeta } from '@/components/row-meta';
import { Section } from '@/components/section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FileText, RefreshCw } from '@/components/ui/icons';
import { useInvalidate } from '@/lib/invalidate';
import { shownText } from '@/lib/text';
import { fetchResources, readResource, SCOPE_SERVER } from './capability-scope';
import { mcpKeys } from './query-keys';
import { type CapabilitySectionProps, offTitle } from './tools-section';
import { TryDialog } from './try-dialog';

/** A template's part still to fill in: `{owner}`. */
const TEMPLATE_PART = /\{[^}]*\}/;

/** A resource to read: its URI, or a template's to fill in, and what to call it. */
interface Reading {
  uri: string;
  label: string;
  isTemplate: boolean;
}

/**
 * Checks a URI typed to read.
 *
 * @param text - The text.
 * @returns What is wrong with it, or undefined.
 */
function uriError(text: string): string | undefined {
  if (text.trim() === '') {
    return 'Type the URI to read.';
  }
  return TEMPLATE_PART.test(text) ? 'Fill in each {part} of the template.' : undefined;
}

/** What a server or workspace offers as resources and templates now, with a way to read each. Untitled. */
export function ResourcesSection({ scope, enabled }: CapabilitySectionProps) {
  const invalidate = useInvalidate();
  const [reading, setReading] = useState<Reading | null>(null);
  const listing = useQuery({
    queryKey: mcpKeys.scopeResources(scope),
    queryFn: () => fetchResources(scope),
    enabled,
  });
  const resources = listing.data?.resources ?? [];
  const templates = listing.data?.resourceTemplates ?? [];
  const count = resources.length + templates.length;
  const read = (label: string, uri: string, isTemplate: boolean) => (
    <Button
      variant="outline"
      size="sm"
      iconSlot={<FileText />}
      onClick={() => setReading({ uri, label, isTemplate })}
      content="Read"
    />
  );

  return (
    <CardLayout
      level={2}
      description={
        scope.kind === SCOPE_SERVER
          ? 'What it offers to read now. Listing them starts it if it is stopped.'
          : 'What its servers offer to read now, each URI prefixed <server>__.'
      }
      actionSlot={
        enabled ? (
          <Button
            variant="outline"
            size="sm"
            iconSlot={<RefreshCw />}
            loading={listing.isFetching}
            onClick={() => void listing.refetch()}
            content="Refresh"
          />
        ) : undefined
      }
      contentSlot={
        enabled ? (
          <>
            <LoadState
              compact
              query={listing}
              what="its resources"
              count={count}
              rows={3}
              emptySlot={<EmptyState compact title="It offers no resources." />}
            />
            {resources.length > 0 ? (
              <List
                label="Resources"
                contentSlot={resources.map((resource) => (
                  <ListItem
                    key={resource.uri}
                    title={resource.title ?? resource.name ?? resource.uri}
                    description={shownText(resource.description)}
                    meta={<RowMeta facts={[resource.uri, resource.mimeType]} />}
                    actionSlot={read(resource.title ?? resource.name ?? resource.uri, resource.uri, false)}
                  />
                ))}
              />
            ) : null}
            {templates.length > 0 ? (
              <Section
                level={3}
                title="Templates"
                description="A URI with parts to fill in before it is read."
                contentSlot={
                  <List
                    label="Resource templates"
                    contentSlot={templates.map((template) => (
                      <ListItem
                        key={template.uriTemplate}
                        title={template.title ?? template.name ?? template.uriTemplate}
                        description={shownText(template.description)}
                        meta={
                          <RowMeta
                            facts={[template.uriTemplate, template.mimeType]}
                            badgesSlot={<Badge variant="outline">Template</Badge>}
                          />
                        }
                        actionSlot={read(
                          template.title ?? template.name ?? template.uriTemplate,
                          template.uriTemplate,
                          true,
                        )}
                      />
                    ))}
                  />
                }
              />
            ) : null}
            {reading === null ? null : (
              <TryDialog
                key={reading.uri}
                open
                onOpenChange={(open) => (open ? undefined : setReading(null))}
                title={`Read ${reading.label}`}
                description="Reads it now. The read shows in the activity."
                fieldLabel="URI"
                fieldDescription={
                  reading.isTemplate ? 'Fill in each {part} of the template.' : 'The resource’s URI, as listed.'
                }
                defaultValue={reading.uri}
                rows={2}
                validate={uriError}
                run={async (text) => ({ answer: (await readResource(scope, text.trim())).contents })}
                onSettled={() => void invalidate(mcpKeys.scopeActivity(scope))}
                submitLabel="Read it"
              />
            )}
          </>
        ) : (
          <EmptyState compact title={offTitle(scope, 'resources')} />
        )
      }
    />
  );
}
