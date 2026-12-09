import {
  FIRST_SETTINGS_TAB,
  MOVED_TO_SETTINGS,
  SETTINGS_TABS,
  settingsTabAt,
  workspaceSlugAt,
} from '../../web/shell/nav.ts';
import { orderWorkspaces } from '../../web/workspaces/order.ts';
import { FIRST_WORKSPACE_TAB, WORKSPACE_TABS, workspaceTabAt } from '../../web/workspaces/settings/tabs.ts';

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

  it('opens Settings on Providers', () => {
    expect(FIRST_SETTINGS_TAB.value).toBe('providers');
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

  it('gives every tab its own path', () => {
    expect(new Set(WORKSPACE_TABS.map((tab) => tab.path)).size).toBe(WORKSPACE_TABS.length);
  });
});
