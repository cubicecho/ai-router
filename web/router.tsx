import { createRootRoute, createRoute, createRouter, lazyRouteComponent, redirect } from '@tanstack/react-router';
import { DEFAULT_SPACE } from '@/consts';
import { AppShell } from '@/shell/app-shell';
import { FIRST_SETTINGS_TAB, MOVED_TO_SETTINGS, SETTINGS_PATH } from '@/shell/nav';

const rootRoute = createRootRoute();

/** Every page, inside the shell. */
const appRoute = createRoute({ getParentRoute: () => rootRoute, id: 'app', component: AppShell });

const indexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  beforeLoad: () => {
    // The space every install has, where most work is done.
    throw redirect({ to: '/spaces/$slug', params: { slug: DEFAULT_SPACE } });
  },
});

const spaceRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/spaces/$slug',
  component: lazyRouteComponent(() => import('@/routes/space'), 'SpaceRoute'),
});

const spaceSettingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/spaces/$slug/settings',
  component: lazyRouteComponent(() => import('@/routes/space-settings'), 'SpaceSettingsRoute'),
});

const taskRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/spaces/$slug/tasks/$taskId',
  component: lazyRouteComponent(() => import('@/routes/task'), 'TaskRoute'),
});

/** Settings: its tabs, each a child route at its own URL. */
const settingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: SETTINGS_PATH,
  component: lazyRouteComponent(() => import('@/routes/settings'), 'SettingsRoute'),
});

const settingsIndexRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: FIRST_SETTINGS_TAB.to, replace: true });
  },
});

const providersRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: 'providers',
  component: lazyRouteComponent(() => import('@/routes/providers'), 'ProvidersRoute'),
});

const serversRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: 'servers',
  component: lazyRouteComponent(() => import('@/routes/servers'), 'ServersRoute'),
});

const machinesRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: 'machines',
  component: lazyRouteComponent(() => import('@/routes/machines'), 'MachinesRoute'),
});

const spacesRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: 'spaces',
  component: lazyRouteComponent(() => import('@/routes/spaces'), 'SpacesRoute'),
});

/** The old addresses of what are now settings tabs, kept for links and bookmarks. */
const movedRoutes = MOVED_TO_SETTINGS.map(({ from, to }) =>
  createRoute({
    getParentRoute: () => appRoute,
    path: from,
    beforeLoad: () => {
      throw redirect({ to, replace: true });
    },
  }),
);

export const router = createRouter({
  routeTree: rootRoute.addChildren([
    appRoute.addChildren([
      indexRoute,
      spaceRoute,
      spaceSettingsRoute,
      taskRoute,
      settingsRoute.addChildren([settingsIndexRoute, providersRoute, serversRoute, machinesRoute, spacesRoute]),
      ...movedRoutes,
    ]),
  ]),
  defaultPreload: 'intent',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
