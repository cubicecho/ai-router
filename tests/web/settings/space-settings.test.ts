import { spaceDoorUrls } from '../../../web/spaces/settings/doors.ts';
import {
  claudeModelsOf,
  harnessScope,
  offeredHarnesses,
  pickKey,
  pickOf,
  providerNameOf,
  spaceModelName,
  workersInScope,
} from '../../../web/spaces/settings/runner-options.ts';
import { slugError, slugFromName } from '../../../web/spaces/settings/slug.ts';

describe('spaceDoorUrls', () => {
  it('builds the two doors under /s/<slug>', () => {
    expect(spaceDoorUrls('http://ai-router.lan:3000/', 'default')).toEqual({
      models: 'http://ai-router.lan:3000/s/default/v1',
      tools: 'http://ai-router.lan:3000/s/default/mcp',
    });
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
    const pick = { harness: 'agent-core' as const, model: spaceModelName('ollama', 'qwen3:32b') };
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
    expect(slugFromName('  My Space! 2 ')).toBe('my-space-2');
  });

  it('checks one as the database does', () => {
    expect(slugError('my-space')).toBeUndefined();
    expect(slugError('-no')).toBeDefined();
    expect(slugError('No')).toBeDefined();
  });
});
