import { ALL_FEATURES_ON, Feature, hasWorkspaces, switchBlocked } from '../../web/app/features.ts';

describe('switchBlocked', () => {
  it('keeps models and tools on while agents uses them', () => {
    expect(switchBlocked(ALL_FEATURES_ON, Feature.Models)).toBe('Agents use it: turn agents off first.');
    expect(switchBlocked(ALL_FEATURES_ON, Feature.Tools)).toBe('Agents use it: turn agents off first.');
    expect(switchBlocked(ALL_FEATURES_ON, Feature.Agents)).toBeNull();
  });

  it('keeps agents off until models and tools are both on', () => {
    expect(switchBlocked({ models: true, tools: false, agents: false }, Feature.Agents)).toBe(
      'Turn models and tools on first.',
    );
    expect(switchBlocked({ models: true, tools: true, agents: false }, Feature.Agents)).toBeNull();
  });

  it('keeps the last part on', () => {
    expect(switchBlocked({ models: false, tools: true, agents: false }, Feature.Tools)).toBe('One part stays on.');
    expect(switchBlocked({ models: false, tools: true, agents: false }, Feature.Models)).toBeNull();
  });
});

describe('hasWorkspaces', () => {
  it('shows workspaces while tools or agents is on, and not for models alone', () => {
    expect(hasWorkspaces({ models: false, tools: true, agents: false })).toBe(true);
    expect(hasWorkspaces({ models: true, tools: false, agents: false })).toBe(false);
  });
});
