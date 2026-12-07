import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { McpToolFieldsFragment } from '@/__generated__/mcp-router';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { RowMeta, rowNameFact } from '@/components/row-meta';
import { Button } from '@/components/ui/button';
import { CodeBlock } from '@/components/ui/code';
import { Play } from '@/components/ui/icons';
import { shownText } from '@/lib/text';
import { CapabilityCard, type CapabilitySectionProps } from './capability-card';
import { type CapabilityScope, callTool, fetchTools, SCOPE_SERVER, SCOPE_WORKSPACE } from './capability-scope';
import { mcpKeys } from './query-keys';
import { argumentsTemplate, jsonObjectError, prettyJson, schemaArgumentNames } from './shapes';
import { TryDialog } from './try-dialog';

/** What the tools card says, by whose tools they are. */
const DESCRIPTIONS = {
  [SCOPE_SERVER]:
    'What it offers now. Listing them starts it if it is stopped. Through mcp-router’s gathered endpoint each is <server>__<tool>.',
  [SCOPE_WORKSPACE]:
    'What its servers offer now, each as <server>__<tool>, run on the workspace’s own instance of that server.',
} as const satisfies Record<CapabilityScope['kind'], string>;

/** What a server or workspace offers as tools now, asked of it, with a way to call each. Untitled: its tab names it. */
export function ToolsSection({ scope, enabled }: CapabilitySectionProps) {
  const [trying, setTrying] = useState<McpToolFieldsFragment | null>(null);
  const tools = useQuery({
    queryKey: mcpKeys.scopeTools(scope),
    queryFn: () => fetchTools(scope),
    enabled,
  });
  const rows = tools.data ?? [];

  return (
    <CapabilityCard
      scope={scope}
      enabled={enabled}
      noun="tools"
      descriptions={DESCRIPTIONS}
      query={tools}
      count={rows.length}
      contentSlot={
        <>
          <List
            label="Tools"
            contentSlot={rows.map((tool) => (
              <ListItem
                key={tool.name}
                title={tool.title ?? tool.name}
                description={shownText(tool.description)}
                meta={<RowMeta facts={[rowNameFact(tool.title, tool.name)]} />}
                actionSlot={
                  <Button
                    variant="outline"
                    size="sm"
                    iconSlot={<Play />}
                    onClick={() => setTrying(tool)}
                    content="Try"
                  />
                }
              />
            ))}
          />
          {trying === null ? null : (
            <TryDialog
              key={trying.name}
              open
              onOpenChange={(open) => (open ? undefined : setTrying(null))}
              title={`Try ${trying.name}`}
              description={trying.description ?? 'Calls the tool now. The call shows in the activity.'}
              fieldLabel="Arguments"
              fieldDescription="One JSON object, matching what it takes."
              defaultValue={argumentsTemplate(schemaArgumentNames(trying.inputSchema))}
              rows={6}
              validate={jsonObjectError}
              run={async (text) => {
                const result = await callTool(scope, trying.name, JSON.parse(text));
                return { answer: result, reportedFailure: result.isError };
              }}
              scope={scope}
              referenceSlot={
                trying.inputSchema === null ? null : (
                  <CodeBlock
                    title="What it takes"
                    language="json"
                    content={prettyJson(trying.inputSchema)}
                    maxHeight="sm"
                  />
                )
              }
              submitLabel="Call it"
            />
          )}
        </>
      }
    />
  );
}
