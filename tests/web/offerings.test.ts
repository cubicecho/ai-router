import { describe, expect, it } from 'vitest';
import { pairOf } from '../../web/agents/offerings.ts';

// The offer dialog picks one side of an offering and is given the other: a workspace for an agent's page, an agent
// for a workspace's.

describe('pairOf', () => {
  it('pairs a picked workspace with the given agent', () => {
    const pair = pairOf({ picks: 'workspace', agentId: 'agent-1' }, 'workspace-1');

    expect(pair).toEqual({ workspaceId: 'workspace-1', agentId: 'agent-1' });
  });

  it('pairs a picked agent with the given workspace', () => {
    const pair = pairOf({ picks: 'agent', workspaceId: 'workspace-1' }, 'agent-1');

    expect(pair).toEqual({ workspaceId: 'workspace-1', agentId: 'agent-1' });
  });
});
