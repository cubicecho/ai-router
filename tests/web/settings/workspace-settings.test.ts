import { workspaceDoors } from '../../../web/workspaces/settings/doors.ts';
import {
  claudeModelsOf,
  harnessScope,
  offeredHarnesses,
  pickKey,
  pickOf,
  providerNameOf,
  workersInScope,
  workspaceModelName,
} from '../../../web/workspaces/settings/runner-options.ts';
import { slugError, slugFromName } from '../../../web/workspaces/settings/slug.ts';

describe('workspaceDoors', () => {
  const qwen = { name: 'qwen4', isDefault: true };
  const opus = { name: 'opus', isDefault: false };

  it('builds the tools URL under /mcp/w/<slug> and the agents base URL', () => {
    const doors = workspaceDoors('http://ai-router.lan:3000/', 'default', []);
    expect(doors.tools).toBe('http://ai-router.lan:3000/mcp/w/default');
    expect(doors.agentsBase).toBe('http://ai-router.lan:3000/agents');
    expect(doors.agents).toEqual([]);
  });

  it('names the agents as /agents does: <slug> for the default runner first, then <slug>/<runner> for each', () => {
    expect(workspaceDoors('http://x', 'home', [opus, qwen]).agents).toEqual([
      { name: 'home', runner: qwen, isDefault: true },
      { name: 'home/opus', runner: opus, isDefault: false },
      { name: 'home/qwen4', runner: qwen, isDefault: false },
    ]);
  });

  it('has no bare <slug> without a default runner', () => {
    expect(workspaceDoors('http://x', 'home', [opus]).agents.map((agent) => agent.name)).toEqual(['home/opus']);
  });
});

describe('runner options', () => {
  const worker = (id: string, harnesses: unknown) => ({ id, harnesses });
  const claudeOnly = worker('w1', [{ name: 'claude', models: ['opus', 'sonnet', 'custom'] }]);
  const agentAny = worker('w2', [
    { name: 'agent-core', models: [] },
    { name: 'claude', models: ['haiku'] },
  ]);

  it('round-trips a pick through its key', () => {
    const pick = { harness: 'agent-core' as const, model: workspaceModelName('ollama', 'qwen3:32b') };
    expect(pickOf(pickKey(pick))).toEqual(pick);
    expect(pickOf('nonsense')).toBeNull();
    expect(providerNameOf(pick.model)).toBe('ollama');
  });

  it('offers what the picked workers run, or every worker’s while none is picked', () => {
    expect(workersInScope([claudeOnly, agentAny], new Set(['w1']))).toEqual([claudeOnly]);
    expect(workersInScope([claudeOnly, agentAny], new Set())).toEqual([claudeOnly, agentAny]);
  });

  it('unions the claude models, Claude Code’s names first', () => {
    expect(claudeModelsOf(harnessScope([claudeOnly, agentAny], 'claude'))).toEqual([
      'sonnet',
      'opus',
      'haiku',
      'custom',
    ]);
  });

  it('reads an empty list as any model, and a missing harness as not offered', () => {
    expect(harnessScope([claudeOnly, agentAny], 'agent-core')).toEqual({ isOffered: true, models: null });
    expect(harnessScope([claudeOnly], 'agent-core')).toEqual({ isOffered: false, models: new Set() });
  });

  it('skips what a worker reported malformed', () => {
    expect(offeredHarnesses([{ name: 'x' }, 'claude', { name: 'claude', models: ['opus', 3] }])).toEqual([
      { name: 'claude', models: ['opus'] },
    ]);
    expect(offeredHarnesses(null)).toEqual([]);
  });
});

describe('slugs', () => {
  it('suggests one from a name', () => {
    expect(slugFromName('  My Workspace! 2 ')).toBe('my-workspace-2');
  });

  it('checks one as the database does', () => {
    expect(slugError('my-workspace')).toBeUndefined();
    expect(slugError('-no')).toBeDefined();
    expect(slugError('No')).toBeDefined();
  });
});
