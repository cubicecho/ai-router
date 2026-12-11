import { useState } from 'react';
import {
  CallServerToolDocument,
  GetServerPromptDocument,
  ReadServerResourceDocument,
  type ServerCapabilitiesQuery,
  type ServerTrialFieldsFragment,
} from '@/__generated__/graphql';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatCount } from '@/lib/format';
import { request } from '@/lib/gql';
import {
  type ArgumentField,
  type ArgumentValues,
  argumentsFrom,
  expandTemplate,
  fieldsOfPrompt,
  fieldsOfSchema,
  fieldsOfTemplate,
  stringsFrom,
} from '@/servers/schema-form';
import { ServerActivity } from '@/servers/server-activity';
import { TryForm } from '@/servers/try-form';

/** What a server offers, as `serverCapabilities` answers it. */
type Capabilities = ServerCapabilitiesQuery['serverCapabilities'];

/** The tabs, by value. */
const TAB = { Tools: 'tools', Resources: 'resources', Prompts: 'prompts', Activity: 'activity' } as const;

/** What the tabs are given. */
export interface CapabilityTabsProps {
  serverId: string;
  capabilities: Capabilities;
}

/** One thing a tab lists, to pick and try. */
interface Tryable {
  /** Tells it from the rest of its tab. */
  id: string;
  title: string;
  description: string | null;
  /** A second line: a URI, a MIME type. */
  detail: string | null;
  fields: ArgumentField[];
  runLabel: string;
  run: (values: ArgumentValues) => Promise<ServerTrialFieldsFragment>;
}

/**
 * Builds a try that refuses before sending when the form's values can't be arguments.
 *
 * @param send - Sends the arguments.
 * @param fields - The form's fields.
 * @returns The run.
 */
function checkedRun(
  send: (args: Record<string, unknown>) => Promise<ServerTrialFieldsFragment>,
  fields: readonly ArgumentField[],
): Tryable['run'] {
  return (values) => {
    const outcome = argumentsFrom(fields, values);
    if (!outcome.ok) {
      return Promise.reject(new Error(outcome.error));
    }
    return send(outcome.arguments);
  };
}

/**
 * Lists one tab's things, the picked one with its form under the list.
 *
 * @param props - The things, what they are called and what the tab says when there are none.
 * @returns The tab's body.
 */
function TryList({ items, what, emptyTitle }: { items: Tryable[]; what: string; emptyTitle: string }) {
  const [pickedId, setPickedId] = useState<string | null>(items[0]?.id ?? null);
  const picked = items.find(({ id }) => id === pickedId);
  if (items.length === 0) {
    return <EmptyState compact title={emptyTitle} />;
  }
  return (
    <div className="grid gap-4">
      <p className="text-foreground/70 text-sm">{`${formatCount(items.length, what)}. Pick one to try it.`}</p>
      <List
        label={what}
        contentSlot={items.map((item) => (
          <ListItem
            key={item.id}
            title={item.title}
            titleClassName="font-mono"
            description={[item.description, item.detail].filter((line) => line !== null && line !== '').join(' · ')}
            selected={item.id === pickedId}
            meta={item.id === pickedId ? 'Picked' : undefined}
            onClick={() => setPickedId(item.id)}
          />
        ))}
      />
      {picked === undefined ? null : (
        <TryForm
          key={picked.id}
          title={picked.title}
          description={picked.detail}
          fields={picked.fields}
          runLabel={picked.runLabel}
          onRun={picked.run}
        />
      )}
    </div>
  );
}

/**
 * The server's tools, each with a form from its input schema.
 *
 * @param serverId - The server.
 * @param capabilities - What it offers.
 * @returns The tools as things to try.
 */
function toolsOf(serverId: string, { tools }: Capabilities): Tryable[] {
  return tools.map((tool) => {
    const fields = fieldsOfSchema(tool.inputSchema);
    const send = async (args: Record<string, unknown>) =>
      (await request(CallServerToolDocument, { id: serverId, name: tool.name, arguments: args })).callServerTool;
    return {
      id: tool.name,
      title: tool.name,
      description: tool.title ?? tool.description,
      detail: tool.title === null ? null : tool.description,
      fields,
      runLabel: 'Call',
      run: checkedRun(send, fields),
    };
  });
}

/**
 * The server's resources, read as they are, and its templates, read once their variables are filled.
 *
 * @param serverId - The server.
 * @param capabilities - What it offers.
 * @returns The resources and templates as things to try.
 */
function resourcesOf(serverId: string, { resources, resourceTemplates }: Capabilities): Tryable[] {
  const read = async (uri: string) =>
    (await request(ReadServerResourceDocument, { id: serverId, uri })).readServerResource;
  const plain = resources.map(
    (resource): Tryable => ({
      id: resource.uri,
      title: resource.title ?? resource.name,
      description: resource.description ?? null,
      detail: [resource.uri, resource.mimeType].filter((part) => part !== null).join(' · '),
      fields: [],
      runLabel: 'Read',
      run: () => read(resource.uri),
    }),
  );
  const templated = resourceTemplates.map((template): Tryable => {
    const fields = fieldsOfTemplate(template.uriTemplate);
    return {
      id: template.uriTemplate,
      title: template.title ?? template.name,
      description: template.description ?? null,
      detail: template.uriTemplate,
      fields,
      runLabel: 'Read',
      run: (values) => read(expandTemplate(template.uriTemplate, stringsFrom(fields, values))),
    };
  });
  return [...plain, ...templated];
}

/**
 * The server's prompts, each with a field per argument.
 *
 * @param serverId - The server.
 * @param capabilities - What it offers.
 * @returns The prompts as things to try.
 */
function promptsOf(serverId: string, { prompts }: Capabilities): Tryable[] {
  return prompts.map((prompt) => {
    const fields = fieldsOfPrompt(prompt.arguments);
    return {
      id: prompt.name,
      title: prompt.name,
      description: prompt.title ?? prompt.description ?? null,
      detail: prompt.title === null ? null : (prompt.description ?? null),
      fields,
      runLabel: 'Get',
      run: async (values) =>
        (
          await request(GetServerPromptDocument, {
            id: serverId,
            name: prompt.name,
            arguments: stringsFrom(fields, values),
          })
        ).getServerPrompt,
    };
  });
}

/**
 * A server's tools, resources and prompts, a tab each: pick one, fill its form, and run it. A last tab is its activity.
 *
 * @param props - The server and what it offers.
 * @returns The tabs.
 */
export function CapabilityTabs({ serverId, capabilities }: CapabilityTabsProps) {
  const tools = toolsOf(serverId, capabilities);
  const resources = resourcesOf(serverId, capabilities);
  const prompts = promptsOf(serverId, capabilities);
  return (
    <Tabs defaultValue={TAB.Tools}>
      <TabsList aria-label="What the server offers">
        <TabsTrigger value={TAB.Tools}>{`Tools (${tools.length})`}</TabsTrigger>
        <TabsTrigger value={TAB.Resources}>{`Resources (${resources.length})`}</TabsTrigger>
        <TabsTrigger value={TAB.Prompts}>{`Prompts (${prompts.length})`}</TabsTrigger>
        <TabsTrigger value={TAB.Activity}>Activity</TabsTrigger>
      </TabsList>
      <TabsContent value={TAB.Tools} className="mt-4">
        <TryList items={tools} what="tool" emptyTitle="It offers no tools." />
      </TabsContent>
      <TabsContent value={TAB.Resources} className="mt-4">
        <TryList items={resources} what="resource" emptyTitle="It offers no resources." />
      </TabsContent>
      <TabsContent value={TAB.Prompts} className="mt-4">
        <TryList items={prompts} what="prompt" emptyTitle="It offers no prompts." />
      </TabsContent>
      <TabsContent value={TAB.Activity} className="mt-4">
        <ServerActivity serverId={serverId} />
      </TabsContent>
    </Tabs>
  );
}
