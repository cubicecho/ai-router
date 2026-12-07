import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { WorkspaceAgentsDocument } from '@/__generated__/agent-router';
import { RowMeta, rowNameFact } from '@/components/row-meta';
import { Badge } from '@/components/ui/badge';
import { request } from '@/lib/gql';
import { OfferingsCard } from './offerings-card';
import { agentKeys } from './query-keys';
import { displayNameOf } from './shapes';

/** What the section is given. */
export interface WorkspaceAgentsSectionProps {
  workspaceId: string;
}

/**
 * The agents a workspace offers: the only ones an app calling with its keys may list and run. Untitled: its tab names
 * it.
 */
export function WorkspaceAgentsSection({ workspaceId }: WorkspaceAgentsSectionProps) {
  const entries = useQuery({
    queryKey: agentKeys.workspaceAgents(workspaceId),
    queryFn: () => request('agent-router', WorkspaceAgentsDocument, { workspaceId }),
  });
  const rows = entries.data?.workspaceAgents ?? [];
  const taken = new Set(rows.map((row) => row.agentId));
  const choices = (entries.data?.agents ?? []).filter((agent) => !taken.has(agent.id));

  return (
    <OfferingsCard
      description="An app with this workspace's key sees only these agents."
      listLabel="Agents"
      rows={rows.map((entry) => {
        const name = entry.agent === null ? 'A deleted agent' : displayNameOf(entry.agent);
        return {
          id: entry.id,
          title: name,
          meta: (
            <RowMeta
              facts={[entry.agent === null ? null : rowNameFact(name, entry.agent.name)]}
              badgesSlot={entry.agent?.liveRevisionId === null ? <Badge variant="warning-soft">Can't run</Badge> : null}
            />
          ),
          linkSlot:
            entry.agent === null ? undefined : (
              <Link to="/agent-router/agents/$agentId" params={{ agentId: entry.agentId }} />
            ),
          removeTitle: `Stop offering ${name} here?`,
        };
      })}
      removeDescription="Apps with this workspace's keys are refused it from their next request. The agent itself is kept."
      load={{ query: entries, what: 'its agents' }}
      emptyTitle={
        choices.length === 0
          ? 'No agents yet. Add one on the Agents page, then offer it here.'
          : 'No agents yet, so apps here have nothing to run.'
      }
      isAddableWhenEmpty={choices.length > 0}
      add={{
        label: 'Add agent',
        disabled: entries.isPending || choices.length === 0,
        hint: entries.data !== undefined && choices.length === 0 ? 'Every agent is offered here already.' : undefined,
      }}
      dialog={{
        title: 'Add an agent',
        offer: { picks: 'agent', workspaceId },
        options: choices.map((agent) => {
          const name = displayNameOf(agent);
          return { value: agent.id, label: name === agent.name ? name : `${name} (${agent.name})` };
        }),
      }}
    />
  );
}
