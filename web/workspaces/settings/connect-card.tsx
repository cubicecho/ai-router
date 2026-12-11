import { useFeatures } from '@/app/features-context';
import { CardLayout } from '@/components/card-layout';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Section } from '@/components/section';
import { CodeBlock } from '@/components/ui/code';
import { CopyButton } from '@/components/ui/copy-button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { joinStats } from '@/lib/format';
import { modelsSnippets, type Snippet, toolsSnippets } from '@/workspaces/settings/connect-snippets';
import { workspaceDoors } from '@/workspaces/settings/doors';
import type { SettingsRunner } from '@/workspaces/settings/types';

/** What the Connect card is given. */
export interface ConnectCardProps {
  slug: string;
  runners: readonly SettingsRunner[];
}

/** What a set of snippet tabs is given. */
interface SnippetTabsProps {
  /** What the tabs are for, as their list is named. */
  label: string;
  snippets: readonly Snippet[];
}

/**
 * A tab per snippet, each a block with its copy button.
 *
 * @param props - The tabs' name and the snippets.
 * @returns The tabs.
 */
function SnippetTabs({ label, snippets }: SnippetTabsProps) {
  const toast = useToast();
  const onCopyError = () => toast('The browser refused the clipboard. Select the text and copy it instead.');
  return (
    <Tabs defaultValue={snippets[0]?.value}>
      <TabsList aria-label={label}>
        {snippets.map(({ value, title }) => (
          <TabsTrigger key={value} value={value}>
            {title}
          </TabsTrigger>
        ))}
      </TabsList>
      {snippets.map(({ value, title, language, content }) => (
        <TabsContent key={value} value={value} className="pt-2">
          <CodeBlock
            title={title}
            language={language}
            content={content}
            actionSlot={<CopyButton value={content} onError={onCopyError} />}
          />
        </TabsContent>
      ))}
    </Tabs>
  );
}

/**
 * How apps reach the workspace, each part while it is on: the models at /v1 and the tools at /mcp/w/<slug>, each with
 * snippets to paste into a client, and the agents' MCP URL with each agent's name.
 *
 * @param props - The workspace's slug and runners.
 * @returns The card.
 */
export function ConnectCard({ slug, runners }: ConnectCardProps) {
  const doors = workspaceDoors(window.location.origin, slug, runners);
  const features = useFeatures();
  return (
    <CardLayout
      level={2}
      title="Connect"
      description="Point a client at the app. There is no key: use it only on a network you trust."
      contentSlot={
        <div className="flex flex-col gap-6">
          {features.models ? (
            <Section
              level={3}
              title="Models"
              description={`Every provider's models, as <provider>/<model>, for any OpenAI client: ${doors.models}`}
              contentSlot={<SnippetTabs label="Models snippets" snippets={modelsSnippets(doors.models)} />}
            />
          ) : null}
          {features.tools ? (
            <Section
              level={3}
              title="Tools"
              description={`This workspace's MCP servers' tools, over Streamable HTTP: ${doors.tools}`}
              contentSlot={
                <SnippetTabs label="Tools snippets" snippets={toolsSnippets(doors.tools, doors.toolsLabel)} />
              }
            />
          ) : null}
          {features.agents ? (
            <Section
              level={3}
              title="Agents"
              description="MCP over Streamable HTTP, with list_agents and run_agent. Name one of the agents below in run_agent: each runs a task on its runner with these tools."
              contentSlot={
                <PropertyList
                  contentSlot={[
                    <PropertyRow
                      key="agents"
                      label="Agents"
                      value={doors.agentTools}
                      code
                      copyValue={doors.agentTools}
                      copyLabel="Copy the agents' MCP URL"
                    />,
                    ...doors.agents.map((agent) => (
                      <PropertyRow
                        key={agent.name}
                        label={agent.runner.name}
                        value={agent.name}
                        hint={joinStats(agent.runner.harness, agent.runner.model)}
                        code
                        copyValue={agent.name}
                        copyLabel={`Copy the agent name ${agent.name}`}
                      />
                    )),
                  ]}
                />
              }
            />
          ) : null}
        </div>
      }
    />
  );
}
