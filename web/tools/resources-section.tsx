import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { RowMeta } from '@/components/row-meta';
import { Section } from '@/components/section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FileText } from '@/components/ui/icons';
import { shownText } from '@/lib/text';
import { CapabilityCard, type CapabilitySectionProps } from './capability-card';
import { type CapabilityScope, fetchResources, readResource, SCOPE_SERVER, SCOPE_WORKSPACE } from './capability-scope';
import { mcpKeys } from './query-keys';
import { TryDialog } from './try-dialog';

/** What the resources card says, by whose resources they are. */
const DESCRIPTIONS = {
  [SCOPE_SERVER]: 'What it offers to read now. Listing them starts it if it is stopped.',
  [SCOPE_WORKSPACE]: 'What its servers offer to read now, each URI prefixed <server>__.',
} as const satisfies Record<CapabilityScope['kind'], string>;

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
    <CapabilityCard
      scope={scope}
      enabled={enabled}
      noun="resources"
      descriptions={DESCRIPTIONS}
      query={listing}
      count={count}
      contentSlot={
        <>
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
              scope={scope}
              submitLabel="Read it"
            />
          )}
        </>
      }
    />
  );
}
