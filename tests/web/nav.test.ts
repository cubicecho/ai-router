import { ALL_FEATURES_ON } from '../../web/app/features.ts';
import {
  FIRST_SETTINGS_TAB,
  MOVED_TO_SETTINGS,
  SETTINGS_TABS,
  settingsTabAt,
  settingsTabsFor,
  workspaceSlugAt,
} from '../../web/shell/nav.ts';
import { orderWorkspaces } from '../../web/workspaces/order.ts';
import {
  FIRST_WORKSPACE_TAB,
  WORKSPACE_TABS,
  workspaceTabAt,
  workspaceTabsFor,
} from '../../web/workspaces/settings/tabs.ts';

describe('settingsTabAt', () => {
  it.each(SETTINGS_TABS.map((tab) => [tab.to, tab.value]))('finds %s as the %s tab', (path, value) => {
    expect(settingsTabAt(path)?.value).toBe(value);
  });

  it('finds a tab under a deeper path', () => {
    expect(settingsTabAt('/settings/servers/anything')?.value).toBe('servers');
  });

  it.each(['/settings', '/settings/providersx', '/providers', '/workspaces/default'])('finds no tab at %s', (path) => {
    expect(settingsTabAt(path)).toBeUndefined();
  });

  it('opens Settings on General', () => {
    expect(FIRST_SETTINGS_TAB.value).toBe('general');
  });
});

describe('settingsTabsFor', () => {
  it('shows every tab while every part is on', () => {
    expect(settingsTabsFor(ALL_FEATURES_ON)).toEqual([...SETTINGS_TABS]);
  });

  it('shows General, Providers and Pools alone while only models is on', () => {
    const tabs = settingsTabsFor({ models: true, tools: false, agents: false });
    expect(tabs.map((tab) => tab.value)).toEqual(['general', 'providers', 'pools']);
  });

  it('shows MCP servers and not Machines while tools is on without agents', () => {
    const tabs = settingsTabsFor({ models: false, tools: true, agents: false });
    expect(tabs.map((tab) => tab.value)).toEqual(['general', 'servers']);
  });

  it('has no Workspaces tab: the sidebar lists them', () => {
    expect(settingsTabAt('/settings/workspaces')).toBeUndefined();
  });
});

describe('MOVED_TO_SETTINGS', () => {
  it('sends each old page to a settings tab', () => {
    for (const { to } of MOVED_TO_SETTINGS) {
      expect(settingsTabAt(to)?.to).toBe(to);
    }
  });
});

describe('workspaceSlugAt', () => {
  it.each([
    ['/workspaces/default', 'default'],
    ['/workspaces/work/settings', 'work'],
  ])('finds the workspace of %s', (path, slug) => {
    expect(workspaceSlugAt(path)).toBe(slug);
  });

  it.each(['/', '/workspaces', '/workspaces/', '/settings/workspaces'])('finds no workspace at %s', (path) => {
    expect(workspaceSlugAt(path)).toBeUndefined();
  });
});

describe('orderWorkspaces', () => {
  it('puts the default workspace first, then the rest by name whatever their case', () => {
    const workspaces = [
      { slug: 'zed', name: 'zed' },
      { slug: 'default', name: 'Default' },
      { slug: 'alpha', name: 'Alpha' },
      { slug: 'beta', name: 'beta' },
    ];
    expect(orderWorkspaces(workspaces).map((workspace) => workspace.slug)).toEqual(['default', 'alpha', 'beta', 'zed']);
  });

  it('leaves the list it is given as it was', () => {
    const workspaces = [
      { slug: 'b', name: 'B' },
      { slug: 'a', name: 'A' },
    ];
    orderWorkspaces(workspaces);
    expect(workspaces[0]?.slug).toBe('b');
  });
});

describe('workspaceTabAt', () => {
  it.each([
    ['/workspaces/home', 'connect'],
    ['/workspaces/home/', 'connect'],
    ['/workspaces/home/models', 'models'],
    ['/workspaces/home/mcp-servers', 'mcp-servers'],
    ['/workspaces/home/workers', 'workers'],
    ['/workspaces/home/general', 'general'],
  ])('finds the tab of %s', (path, value) => {
    expect(workspaceTabAt(path).value).toBe(value);
  });

  it('falls back to the first tab for a path no tab has', () => {
    expect(workspaceTabAt('/workspaces/home/nowhere')).toBe(FIRST_WORKSPACE_TAB);
  });

  it('keeps Connect and General and hides the agents’ tabs while agents is off', () => {
    const tabs = workspaceTabsFor({ models: true, tools: true, agents: false });
    expect(tabs.map((tab) => tab.value)).toEqual(['connect', 'mcp-servers', 'general']);
  });

  it('gives every tab its own path', () => {
    expect(new Set(WORKSPACE_TABS.map((tab) => tab.path)).size).toBe(WORKSPACE_TABS.length);
  });
});
