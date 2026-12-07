import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { McpPromptFieldsFragment } from '@/__generated__/mcp-router';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { RowMeta, rowNameFact } from '@/components/row-meta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Play } from '@/components/ui/icons';
import { recordOf } from '@/lib/json';
import { shownText } from '@/lib/text';
import { CapabilityCard, type CapabilitySectionProps } from './capability-card';
import { type CapabilityScope, fetchPrompts, getPrompt, SCOPE_SERVER, SCOPE_WORKSPACE } from './capability-scope';
import { mcpKeys } from './query-keys';
import { argumentsTemplate, jsonObjectError } from './shapes';
import { TryDialog } from './try-dialog';

/** What the prompts card says, by whose prompts they are. */
const DESCRIPTIONS = {
  [SCOPE_SERVER]: 'The prompts it offers now. Listing them starts it if it is stopped.',
  [SCOPE_WORKSPACE]: 'The prompts its servers offer now, each as <server>__<prompt>.',
} as const satisfies Record<CapabilityScope['kind'], string>;

/**
 * Names the arguments a prompt takes.
 *
 * @param prompt - The prompt.
 * @returns Their names, in its order.
 */
function argumentNamesOf(prompt: McpPromptFieldsFragment): string[] {
  return (prompt.arguments ?? []).map((argument) => argument.name);
}

/**
 * Lists the arguments a prompt takes, for its row.
 *
 * @param prompt - The prompt.
 * @returns Such as "topic, tone"; undefined when it takes none.
 */
function argumentsFact(prompt: McpPromptFieldsFragment): string | undefined {
  const names = argumentNamesOf(prompt);
  return names.length === 0 ? undefined : names.join(', ');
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
  const [trying, setTrying] = useState<McpPromptFieldsFragment | null>(null);
  const prompts = useQuery({
    queryKey: mcpKeys.scopePrompts(scope),
    queryFn: () => fetchPrompts(scope),
    enabled,
  });
  const rows = prompts.data ?? [];

  return (
    <CapabilityCard
      scope={scope}
      enabled={enabled}
      noun="prompts"
      descriptions={DESCRIPTIONS}
      query={prompts}
      count={rows.length}
      contentSlot={
        <>
          <List
            label="Prompts"
            contentSlot={rows.map((prompt) => (
              <ListItem
                key={prompt.name}
                title={prompt.title ?? prompt.name}
                description={shownText(prompt.description)}
                meta={<RowMeta facts={[rowNameFact(prompt.title, prompt.name), argumentsFact(prompt)]} />}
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
              defaultValue={argumentsTemplate(argumentNamesOf(trying))}
              rows={5}
              validate={(text) => promptArgumentsError(trying, text)}
              run={async (text) => ({ answer: await getPrompt(scope, trying.name, JSON.parse(text)) })}
              scope={scope}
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
      }
    />
  );
}
