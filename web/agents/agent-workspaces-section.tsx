import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AgentWorkspaceChoicesDocument } from '@/__generated__/agent-router';
import { agentKeys } from '@/agents/query-keys';
import { request } from '@/lib/gql';
import type { AgentRecord } from './agent-overview';
import { OfferingsCard } from './offerings-card';

/** What the section is given. */
export interface AgentWorkspacesSectionProps {
  agent: AgentRecord;
  /** What the agent is called on screen. */
  displayName: string;
}

/** The workspaces offering an agent: the only ones whose apps may run it. Untitled: its tab names it. */
export function AgentWorkspacesSection({ agent, displayName }: AgentWorkspacesSectionProps) {
  const choices = useQuery({
    queryKey: agentKeys.workspaceChoices,
    queryFn: () => request('agent-router', AgentWorkspaceChoicesDocument),
  });
  const offeredIn = new Set(
    agent.workspaces.flatMap((entry) => (entry.workspace === null ? [] : [entry.workspace.id])),
  );
  const available = (choices.data?.workspaces ?? []).filter((workspace) => !offeredIn.has(workspace.id));
  const isEveryWorkspace = choices.data !== undefined && available.length === 0;

  return (
    <OfferingsCard
      description="Only apps with these workspaces' keys may run it. Its runs go to the workers each workspace picks."
      listLabel="Workspaces"
      rows={agent.workspaces.map((entry) => {
        const name = entry.workspace?.name ?? 'A deleted workspace';
        return {
          id: entry.id,
          title: name,
          linkSlot:
            entry.workspace === null ? undefined : (
              <Link to="/agent-router/workspaces/$workspaceId" params={{ workspaceId: entry.workspace.id }} />
            ),
          removeTitle: `Stop offering ${displayName} in ${name}?`,
        };
      })}
      removeDescription="Apps with that workspace's keys are refused it from their next request. The agent itself is kept."
      emptyTitle="No workspace offers it yet, so no app can run it."
      isAddableWhenEmpty
      add={{
        label: 'Add to workspace',
        disabled: choices.isPending || isEveryWorkspace,
        hint: isEveryWorkspace ? 'Every workspace offers it already.' : undefined,
      }}
      dialog={{
        title: `Offer ${displayName} in a workspace`,
        offer: { picks: 'workspace', agentId: agent.id },
        options: available.map((workspace) => ({ value: workspace.id, label: workspace.name, meta: workspace.slug })),
      }}
    />
  );
}
