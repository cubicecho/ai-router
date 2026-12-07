import { describe, expect, it } from 'vitest';
import { PoolsAffinityEnum, PoolsStrategyEnum } from '../../web/__generated__/llm-router.ts';
import { draftTargetsOf, nextDraftKey } from '../../web/models/draft-targets.ts';
import { NAME_PATTERN, slugify, workspacePath } from '../../web/models/names.ts';
import { affinityLabel, poolSummary, strategyLabel } from '../../web/models/pool-text.ts';
import { headerRowsError, headersOf } from '../../web/models/provider-headers.ts';
import { membersWith } from '../../web/models/workspace-members.ts';

describe('membersWith', () => {
  const workspace = {
    members: [
      { id: 'm1', providerId: 'a', enabled: true, models: null },
      { id: 'm2', providerId: 'b', enabled: false, models: ['x', null, 'y'] },
      { id: 'm3', providerId: 'c', enabled: true, models: [] },
    ],
  };

  it('keeps the others as they stand and puts the changed member last', () => {
    expect(membersWith(workspace, { providerId: 'a', enabled: false, models: ['m'] })).toEqual([
      { providerId: 'b', enabled: false, models: ['x', 'y'] },
      { providerId: 'c', enabled: true, models: [] },
      { providerId: 'a', enabled: false, models: ['m'] },
    ]);
  });

  it('adds a new member last', () => {
    expect(membersWith(workspace, { providerId: 'd', enabled: true, models: null }).at(-1)).toEqual({
      providerId: 'd',
      enabled: true,
    });
  });

  it('leaves models out for a member that serves every one', () => {
    const members = membersWith(workspace, { providerId: 'b', enabled: true, models: null });
    expect(members.find((member) => member.providerId === 'a')).toEqual({ providerId: 'a', enabled: true });
    expect(members.at(-1)).not.toHaveProperty('models');
  });
});

describe('pool text', () => {
  it('labels a known strategy and affinity', () => {
    expect(strategyLabel(PoolsStrategyEnum.RoundRobin)).toBe('In turn');
    expect(affinityLabel(PoolsAffinityEnum.None)).toBe('Place every call on its own');
  });

  it('shows an unknown value as it came', () => {
    expect(strategyLabel('FASTEST')).toBe('FASTEST');
    expect(affinityLabel('LOOSE')).toBe('LOOSE');
  });

  it('sums a pool up, saying sticky only when it is', () => {
    const sticky = { strategy: PoolsStrategyEnum.LeastBusy, affinity: PoolsAffinityEnum.Sticky };
    expect(poolSummary(sticky, 2)).toBe('Least busy · sticky · 2 targets');
    expect(poolSummary({ ...sticky, affinity: PoolsAffinityEnum.None }, 1)).toBe('Least busy · 1 target');
    expect(poolSummary(sticky, 0)).toBe('Least busy · sticky · No targets');
  });
});

describe('names', () => {
  it.each(['ollama', 'gpu-1', 'a.b_c', '9lives'])('takes %s', (name) => {
    expect(NAME_PATTERN.test(name)).toBe(true);
  });

  it.each(['', 'Ollama', '-x', '.x', 'a b', 'a/b'])('refuses %j', (name) => {
    expect(NAME_PATTERN.test(name)).toBe(false);
  });

  it('slugs a display name as llm-router does', () => {
    expect(slugify('My Team!')).toBe('my-team');
    expect(slugify('  --Dev.  ')).toBe('dev');
    expect(slugify('***')).toBe('');
    expect(slugify('x'.repeat(80))).toHaveLength(64);
  });

  it('builds a workspace path under the router', () => {
    expect(workspacePath('team')).toBe('/w/team/v1');
  });
});

describe('draft targets', () => {
  const targets = [
    { id: 't1', model: 'qwen3:8b', position: 0, provider: { id: 'p1', name: 'ollama', enabled: true } },
    { id: 't2', model: 'gpt-4o', position: 1, provider: { id: 'p2', name: 'openai', enabled: true } },
  ];

  it('keys each target by its place', () => {
    expect(draftTargetsOf(targets)).toEqual([
      { key: 0, providerId: 'p1', providerName: 'ollama', model: 'qwen3:8b' },
      { key: 1, providerId: 'p2', providerName: 'openai', model: 'gpt-4o' },
    ]);
  });

  it('gives an added target a key none has', () => {
    expect(nextDraftKey([])).toBe(0);
    const drafts = draftTargetsOf(targets).reverse();
    expect(nextDraftKey(drafts)).toBe(2);
  });
});

describe('provider headers', () => {
  it('skips a row left blank, and needs a name for a value', () => {
    expect(headerRowsError([{ key: '', value: '' }])).toBeUndefined();
    expect(
      headerRowsError([
        { key: 'X-A', value: '1' },
        { key: ' ', value: '2' },
      ]),
    ).toBe('Header 2 has no name.');
  });

  it('refuses a name used twice', () => {
    expect(
      headerRowsError([
        { key: 'X-A', value: '1' },
        { key: ' X-A ', value: '2' },
      ]),
    ).toBe('X-A is listed twice; each header is sent once.');
  });

  it('saves the named rows with their values trimmed', () => {
    expect(
      headersOf([
        { key: ' X-A ', value: ' Basic a:b ' },
        { key: '', value: '' },
      ]),
    ).toEqual({ 'X-A': 'Basic a:b' });
  });
});
