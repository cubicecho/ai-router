import {
  FIRST_SETTINGS_TAB,
  MOVED_TO_SETTINGS,
  SETTINGS_TABS,
  settingsTabAt,
  spaceSlugAt,
} from '../../web/shell/nav.ts';
import { orderSpaces } from '../../web/spaces/order.ts';

describe('settingsTabAt', () => {
  it.each(SETTINGS_TABS.map((tab) => [tab.to, tab.value]))('finds %s as the %s tab', (path, value) => {
    expect(settingsTabAt(path)?.value).toBe(value);
  });

  it('finds a tab under a deeper path', () => {
    expect(settingsTabAt('/settings/servers/anything')?.value).toBe('servers');
  });

  it.each(['/settings', '/settings/providersx', '/providers', '/spaces/default'])('finds no tab at %s', (path) => {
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

describe('spaceSlugAt', () => {
  it.each([
    ['/spaces/default', 'default'],
    ['/spaces/work/settings', 'work'],
    ['/spaces/work/tasks/123', 'work'],
  ])('finds the space of %s', (path, slug) => {
    expect(spaceSlugAt(path)).toBe(slug);
  });

  it.each(['/', '/spaces', '/spaces/', '/settings/spaces'])('finds no space at %s', (path) => {
    expect(spaceSlugAt(path)).toBeUndefined();
  });
});

describe('orderSpaces', () => {
  it('puts the default space first, then the rest by name whatever their case', () => {
    const spaces = [
      { slug: 'zed', name: 'zed' },
      { slug: 'default', name: 'Default' },
      { slug: 'alpha', name: 'Alpha' },
      { slug: 'beta', name: 'beta' },
    ];
    expect(orderSpaces(spaces).map((space) => space.slug)).toEqual(['default', 'alpha', 'beta', 'zed']);
  });

  it('leaves the list it is given as it was', () => {
    const spaces = [
      { slug: 'b', name: 'B' },
      { slug: 'a', name: 'A' },
    ];
    orderSpaces(spaces);
    expect(spaces[0]?.slug).toBe('b');
  });
});
