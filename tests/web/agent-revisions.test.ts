import { describe, expect, it } from 'vitest';
import { RevisionStanding, standingOf, whoOf } from '../../web/agents/revisions.ts';

// The agent page names who saved each revision, and sorts drafts from the history by where each stands.

describe('who saved a revision', () => {
  const nobody = { savedByWorkspaceId: null, savedByAgentId: null, savedByWorkspace: null, savedByAgent: null };

  it('is a person when no run saved it', () => {
    expect(whoOf(nobody)).toBe('a person');
  });

  it('is the workspace and agent of a run', () => {
    expect(
      whoOf({
        savedByWorkspaceId: 'w1',
        savedByAgentId: 'a1',
        savedByWorkspace: { name: 'task-server' },
        savedByAgent: { name: 'author' },
      }),
    ).toBe('workspace task-server · agent author');
  });

  it('says removed for a workspace or agent gone since', () => {
    expect(whoOf({ ...nobody, savedByWorkspaceId: 'w1', savedByAgentId: 'a1', savedByAgent: { name: 'author' } })).toBe(
      'workspace removed · agent author',
    );
  });
});

describe('where a revision stands', () => {
  const promotedAt = '2026-11-18T09:00:00Z';

  it('is live, retired or a draft', () => {
    expect(standingOf({ id: 'r1', promotedAt }, 'r1')).toBe(RevisionStanding.Live);
    expect(standingOf({ id: 'r2', promotedAt }, 'r1')).toBe(RevisionStanding.Retired);
    expect(standingOf({ id: 'r3', promotedAt: null }, 'r1')).toBe(RevisionStanding.Draft);
    expect(standingOf({ id: 'r3', promotedAt: null }, null)).toBe(RevisionStanding.Draft);
  });
});
