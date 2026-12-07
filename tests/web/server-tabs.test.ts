import { describe, expect, it } from 'vitest';
import {
  SERVER_TABS,
  validateServerSearch,
  validateServersSearch,
  validateWorkspaceSearch,
  WORKSPACE_TABS,
} from '../../web/tools/server-tabs.ts';

describe('server and workspace tabs', () => {
  it('open on the overview and on the servers, then show the same four', () => {
    expect(SERVER_TABS).toEqual(['overview', 'tools', 'resources', 'prompts', 'activity']);
    expect(WORKSPACE_TABS).toEqual(['servers', 'tools', 'resources', 'prompts', 'activity']);
  });
});

describe('validateServerSearch', () => {
  it('keeps a tab the page has, leaves out the default, and drops anything else', () => {
    expect(validateServerSearch({ tab: 'prompts' })).toEqual({ tab: 'prompts' });
    expect(validateServerSearch({ tab: 'overview' })).toEqual({ tab: undefined });
    expect(validateServerSearch({ tab: 'secrets' })).toEqual({ tab: undefined });
  });
});

describe('validateWorkspaceSearch', () => {
  it('does not take a server-only tab', () => {
    expect(validateWorkspaceSearch({ tab: 'activity' })).toEqual({ tab: 'activity' });
    expect(validateWorkspaceSearch({ tab: 'overview' })).toEqual({ tab: undefined });
  });
});

describe('validateServersSearch', () => {
  it('knows the registries tab', () => {
    expect(validateServersSearch({ tab: 'registries' })).toEqual({ tab: 'registries' });
    expect(validateServersSearch({ tab: 'keys' })).toEqual({ tab: undefined });
  });
});
