import { useMutation } from '@tanstack/react-query';
import { type AgentRevisionFieldsFragment, PromoteRevisionDocument } from '@/__generated__/agent-router';
import { useToast } from '@/components/ui/toast';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { agentKeys } from './query-keys';

/**
 * Makes a revision live, from the drafts or the history, and says so once the agent is read again.
 *
 * @returns The mutation, called with the revision.
 */
export function usePromoteRevision() {
  const invalidate = useInvalidate();
  const toast = useToast();
  return useMutation({
    mutationFn: (revision: AgentRevisionFieldsFragment) =>
      request('agent-router', PromoteRevisionDocument, { id: revision.id }),
    onSuccess: async (_answer, revision) => {
      await invalidate(agentKeys.agents);
      void invalidate(agentKeys.workspaces);
      toast(`Revision ${revision.number} is live. Runs use it from their next request.`, 'positive');
    },
  });
}
