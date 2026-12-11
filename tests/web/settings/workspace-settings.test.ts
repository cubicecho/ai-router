import { adminDoor, workspaceDoors } from '../../../web/workspaces/settings/doors.ts';
import {
  claudeModelsOf,
  harnessScope,
  offeredHarnesses,
  pickKey,
  pickOf,
  providerNameOf,
  routerModelsOf,
  workersInScope,
  workspaceModelName,
} from '../../../web/workspaces/settings/runner-options.ts';
import { slugError, slugFromName } from '../../../web/workspaces/settings/slug.ts';

describe('adminDoor', () => {
  it('builds /admin/mcp with its label', () => {
    expect(adminDoor('http://ai-router.lan:3000/')).toEqual({
      url: 'http://ai-router.lan:3000/admin/mcp',
      label: 'ai-router-admin',
    });
  });
});

describe('workspaceDoors', () => {
  const qwen = { name: 'qwen4' };
  const opus = { name: 'opus' };

  it('builds /v1, the tools URL under /mcp/w/<slug> with its label, and root /mcp for the agents', () => {
    const doors = workspaceDoors('http://ai-router.lan:3000/', 'default', []);
    expect(doors.models).toBe('http://ai-router.lan:3000/v1');
    expect(doors.tools).toBe('http://ai-router.lan:3000/mcp/w/default');
    expect(doors.toolsLabel).toBe('ai-router-default');
    expect(doors.agentTools).toBe('http://ai-router.lan:3000/mcp');
    expect(doors.agents).toEqual([]);
  });

  it('names the agents as run_agent takes them: <slug>/<runner> for each runner', () => {
    expect(workspaceDoors('http://x', 'home', [opus, qwen]).agents).toEqual([
      { name: 'home/opus', runner: opus },
      { name: 'home/qwen4', runner: qwen },
    ]);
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

  it('reads opencode as a harness, offered by the workers that name it', () => {
    const opencode = worker('w3', [{ name: 'opencode', models: [] }]);
    expect(offeredHarnesses(opencode.harnesses)).toEqual([{ name: 'opencode', models: [] }]);
    expect(harnessScope([claudeOnly, opencode], 'opencode')).toEqual({ isOffered: true, models: null });
    expect(harnessScope([claudeOnly, agentAny], 'opencode').isOffered).toBe(false);
    const pick = { harness: 'opencode' as const, model: workspaceModelName('ollama', 'qwen3:32b') };
    expect(pickOf(pickKey(pick))).toEqual(pick);
  });

  it('names a provider’s models as /v1 does, narrowed to what the workers name', () => {
    const any = { isOffered: true, models: null };
    expect(routerModelsOf('ollama', ['qwen3', 'llama4'], any)).toEqual(['ollama/qwen3', 'ollama/llama4']);
    const named = { isOffered: true, models: new Set(['ollama/llama4']) };
    expect(routerModelsOf('ollama', ['qwen3', 'llama4'], named)).toEqual(['ollama/llama4']);
    expect(routerModelsOf('ollama', ['qwen3'], { isOffered: false, models: new Set<string>() })).toEqual([]);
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
