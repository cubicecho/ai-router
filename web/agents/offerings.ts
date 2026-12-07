// An offering is an agent offered in a workspace, which the apps calling with that workspace's keys may run.

/** Which side of an offering is picked: a workspace for a given agent, or an agent for a given workspace. */
export type Offer = { picks: 'workspace'; agentId: string } | { picks: 'agent'; workspaceId: string };

/**
 * Pairs the side picked with the side given.
 *
 * @param offer - The side given.
 * @param pickedId - The id picked.
 * @returns The offering's workspace and agent.
 */
export function pairOf(offer: Offer, pickedId: string): { workspaceId: string; agentId: string } {
  return offer.picks === 'workspace'
    ? { workspaceId: pickedId, agentId: offer.agentId }
    : { workspaceId: offer.workspaceId, agentId: pickedId };
}
