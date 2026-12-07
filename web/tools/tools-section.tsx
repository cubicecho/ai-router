import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { McpToolFieldsFragment } from '@/__generated__/mcp-router';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { RowMeta, rowNameFact } from '@/components/row-meta';
import { Button } from '@/components/ui/button';
import { CodeBlock } from '@/components/ui/code';
import { Play, RefreshCw } from '@/components/ui/icons';
import { useInvalidate } from '@/lib/invalidate';
import { shownText } from '@/lib/text';
import { type CapabilityScope, callTool, fetchTools, SCOPE_SERVER } from './capability-scope';
import { mcpKeys } from './query-keys';
import { argumentsTemplate, jsonObjectError, prettyJson } from './shapes';
import { TryDialog } from './try-dialog';

/** What a capability section is given. */
export interface CapabilitySectionProps {
  /** Whose: a server's or a workspace's. */
  scope: CapabilityScope;
  /** Whether to ask at all. A server that is off isn't asked, since asking would start it. */
  enabled: boolean;
}

/**
 * Says why a section has nothing to list.
 *
 * @param scope - The server or workspace.
 * @param what - What it would list: "tools".
 * @returns The empty state's title.
 */
export function offTitle(scope: CapabilityScope, what: string): string {
  return scope.kind === SCOPE_SERVER ? `It is off, so its ${what} aren't listed.` : `It is off.`;
}

/** What a server or workspace offers as tools now, asked of it, with a way to call each. Untitled: its tab names it. */
export function ToolsSection({ scope, enabled }: CapabilitySectionProps) {
  const invalidate = useInvalidate();
  const [trying, setTrying] = useState<McpToolFieldsFragment | null>(null);
  const tools = useQuery({
    queryKey: mcpKeys.scopeTools(scope),
    queryFn: () => fetchTools(scope),
    enabled,
  });
  const rows = tools.data ?? [];

  return (
    <CardLayout
      level={2}
      description={
        scope.kind === SCOPE_SERVER
          ? 'What it offers now. Listing them starts it if it is stopped. Through mcp-router’s gathered endpoint each is <server>__<tool>.'
          : 'What its servers offer now, each as <server>__<tool>, run on the workspace’s own instance of that server.'
      }
      actionSlot={
        enabled ? (
          <Button
            variant="outline"
            size="sm"
            iconSlot={<RefreshCw />}
            loading={tools.isFetching}
            onClick={() => void tools.refetch()}
            content="Refresh"
          />
        ) : undefined
      }
      contentSlot={
        enabled ? (
          <>
            <LoadState
              compact
              query={tools}
              what="its tools"
              count={rows.length}
              rows={3}
              emptySlot={<EmptyState compact title="It offers no tools." />}
            />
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
                defaultValue={argumentsTemplate(trying.inputSchema)}
                rows={6}
                validate={jsonObjectError}
                run={async (text) => {
                  const result = await callTool(scope, trying.name, JSON.parse(text));
                  return { answer: result, reportedFailure: result.isError };
                }}
                onSettled={() => void invalidate(mcpKeys.scopeActivity(scope))}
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
        ) : (
          <EmptyState compact title={offTitle(scope, 'tools')} />
        )
      }
    />
  );
}
