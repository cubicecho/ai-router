import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { McpPromptFieldsFragment } from '@/__generated__/mcp-router';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { RowMeta, rowNameFact } from '@/components/row-meta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Play, RefreshCw } from '@/components/ui/icons';
import { JSON_INDENT } from '@/consts';
import { useInvalidate } from '@/lib/invalidate';
import { recordOf } from '@/lib/json';
import { shownText } from '@/lib/text';
import { fetchPrompts, getPrompt, SCOPE_SERVER } from './capability-scope';
import { mcpKeys } from './query-keys';
import { jsonObjectError } from './shapes';
import { type CapabilitySectionProps, offTitle } from './tools-section';
import { TryDialog } from './try-dialog';

/**
 * Writes a prompt's arguments as a JSON object to fill in.
 *
 * @param prompt - The prompt.
 * @returns Such as `{ "topic": "" }`.
 */
function promptTemplate(prompt: McpPromptFieldsFragment): string {
  const blank = Object.fromEntries((prompt.arguments ?? []).map((argument) => [argument.name, '']));
  return JSON.stringify(blank, null, JSON_INDENT);
}

/**
 * Checks a prompt's arguments as typed: one JSON object of strings, with every required one.
 *
 * @param prompt - The prompt.
 * @param text - The text.
 * @returns What is wrong with it, or undefined.
 */
function promptArgumentsError(prompt: McpPromptFieldsFragment, text: string): string | undefined {
  const shapeError = jsonObjectError(text);
  if (shapeError !== undefined) {
    return shapeError;
  }
  const values = recordOf(JSON.parse(text));
  const notText = Object.entries(values).find(([, value]) => typeof value !== 'string');
  if (notText !== undefined) {
    return `"${notText[0]}" is a string: a prompt's arguments are text.`;
  }
  const missing = (prompt.arguments ?? []).find(
    (argument) => argument.required === true && (values[argument.name] ?? '') === '',
  );
  return missing === undefined ? undefined : `"${missing.name}" is required.`;
}

/** What a server or workspace offers as prompts now, with a way to render each. Untitled: its tab names it. */
export function PromptsSection({ scope, enabled }: CapabilitySectionProps) {
  const invalidate = useInvalidate();
  const [trying, setTrying] = useState<McpPromptFieldsFragment | null>(null);
  const prompts = useQuery({
    queryKey: mcpKeys.scopePrompts(scope),
    queryFn: () => fetchPrompts(scope),
    enabled,
  });
  const rows = prompts.data ?? [];

  return (
    <CardLayout
      level={2}
      description={
        scope.kind === SCOPE_SERVER
          ? 'The prompts it offers now. Listing them starts it if it is stopped.'
          : 'The prompts its servers offer now, each as <server>__<prompt>.'
      }
      actionSlot={
        enabled ? (
          <Button
            variant="outline"
            size="sm"
            iconSlot={<RefreshCw />}
            loading={prompts.isFetching}
            onClick={() => void prompts.refetch()}
            content="Refresh"
          />
        ) : undefined
      }
      contentSlot={
        enabled ? (
          <>
            <LoadState
              compact
              query={prompts}
              what="its prompts"
              count={rows.length}
              rows={3}
              emptySlot={<EmptyState compact title="It offers no prompts." />}
            />
            <List
              label="Prompts"
              contentSlot={rows.map((prompt) => (
                <ListItem
                  key={prompt.name}
                  title={prompt.title ?? prompt.name}
                  description={shownText(prompt.description)}
                  meta={
                    <RowMeta
                      facts={[
                        rowNameFact(prompt.title, prompt.name),
                        (prompt.arguments ?? []).map((argument) => argument.name).join(', ') || undefined,
                      ]}
                    />
                  }
                  actionSlot={
                    <Button
                      variant="outline"
                      size="sm"
                      iconSlot={<Play />}
                      onClick={() => setTrying(prompt)}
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
                description={trying.description ?? 'Renders the prompt now. It shows in the activity.'}
                fieldLabel="Arguments"
                fieldDescription="One JSON object of strings."
                defaultValue={promptTemplate(trying)}
                rows={5}
                validate={(text) => promptArgumentsError(trying, text)}
                run={async (text) => ({ answer: await getPrompt(scope, trying.name, JSON.parse(text)) })}
                onSettled={() => void invalidate(mcpKeys.scopeActivity(scope))}
                referenceSlot={
                  (trying.arguments ?? []).length === 0 ? null : (
                    <PropertyList
                      contentSlot={(trying.arguments ?? []).map((argument) => (
                        <PropertyRow
                          key={argument.name}
                          label={argument.name}
                          labelClassName="font-mono"
                          value={
                            argument.required === true ? (
                              <Badge variant="warning-soft">Required</Badge>
                            ) : (
                              <Badge variant="outline">Optional</Badge>
                            )
                          }
                          hint={shownText(argument.description)}
                        />
                      ))}
                    />
                  )
                }
                submitLabel="Render it"
              />
            )}
          </>
        ) : (
          <EmptyState compact title={offTitle(scope, 'prompts')} />
        )
      }
    />
  );
}
