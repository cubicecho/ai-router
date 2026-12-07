// Who saved a revision and where it stands, as the agent page shows them.

/** Who saved a revision, as the history reads it: a person, or an agent's run for a workspace. agent-router keeps no people. */
export interface RevisionSaver {
  /** The workspace whose run saved it, or null for a person's save. */
  savedByWorkspaceId: string | null;
  /** The agent whose run saved it, or null for a person's save. */
  savedByAgentId: string | null;
  /** That workspace, or null for a person's save and once it is gone. */
  savedByWorkspace: { name: string } | null;
  /** That agent, or null for a person's save and once it is gone. */
  savedByAgent: { name: string } | null;
}

/** What stands in for a workspace or agent deleted since it saved a revision. */
const REMOVED = 'removed';

/**
 * Names who saved a revision.
 *
 * @param revision - The revision's saver.
 * @returns "workspace X · agent Y" for a run's save, or "a person" for anyone signed in to agent-router.
 */
export function whoOf({ savedByWorkspaceId, savedByAgentId, savedByWorkspace, savedByAgent }: RevisionSaver): string {
  const isRunSave = savedByWorkspaceId !== null || savedByAgentId !== null;
  if (isRunSave) {
    return `workspace ${savedByWorkspace?.name ?? REMOVED} · agent ${savedByAgent?.name ?? REMOVED}`;
  }
  return 'a person';
}

/** Where a revision stands: the one live, live once and since replaced, or a draft never live. */
export const RevisionStanding = { Live: 'live', Retired: 'retired', Draft: 'draft' } as const;
export type RevisionStanding = (typeof RevisionStanding)[keyof typeof RevisionStanding];

/**
 * Says where a revision stands. Every live revision has been promoted, so one never promoted is a draft.
 *
 * @param revision - The revision.
 * @param liveRevisionId - Its agent's live revision, or null.
 * @returns Live, retired or draft.
 */
export function standingOf(
  revision: { id: string; promotedAt: string | null },
  liveRevisionId: string | null,
): RevisionStanding {
  if (revision.id === liveRevisionId) {
    return RevisionStanding.Live;
  }
  return revision.promotedAt === null ? RevisionStanding.Draft : RevisionStanding.Retired;
}
