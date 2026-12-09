import { CardLayout } from '@/components/card-layout';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { joinStats } from '@/lib/format';
import { workspaceDoors } from '@/workspaces/settings/doors';
import type { SettingsRunner } from '@/workspaces/settings/types';

/** What the doors card is given. */
export interface DoorsCardProps {
  slug: string;
  runners: readonly SettingsRunner[];
}

/**
 * Where apps reach the workspace, to copy: its tools, the agents' base URL, and each agent's name.
 *
 * @param props - The workspace's slug and runners.
 * @returns The card.
 */
export function DoorsCard({ slug, runners }: DoorsCardProps) {
  const doors = workspaceDoors(window.location.origin, slug, runners);
  return (
    <CardLayout
      level={2}
      title="For apps"
      description="Point an MCP client at its tools, or an OpenAI client at its agents. There is no key: use them only on a network you trust."
      contentSlot={
        <PropertyList
          contentSlot={[
            <PropertyRow
              key="tools"
              label="Tools"
              value={doors.tools}
              hint="MCP over Streamable HTTP: the tools of the servers below."
              code
              copyValue={doors.tools}
              copyLabel="Copy the tools URL"
            />,
            <PropertyRow
              key="agents"
              label="Agents"
              value={doors.agentsBase}
              hint="OpenAI's base URL. Ask for one of the models below: each runs a task on its runner with these tools."
              code
              copyValue={doors.agentsBase}
              copyLabel="Copy the agents URL"
            />,
            ...doors.agents.map((agent) => (
              <PropertyRow
                key={agent.name}
                label={agent.isDefault ? 'Default agent' : agent.runner.name}
                value={agent.name}
                hint={
                  agent.isDefault
                    ? `The default runner, ${agent.runner.name}`
                    : joinStats(agent.runner.harness, agent.runner.model)
                }
                code
                copyValue={agent.name}
                copyLabel={`Copy the agent name ${agent.name}`}
              />
            )),
          ]}
        />
      }
    />
  );
}
