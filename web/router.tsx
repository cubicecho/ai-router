import { createRootRoute, createRoute, createRouter, lazyRouteComponent, redirect } from '@tanstack/react-router';
import { DEFAULT_SPACE } from '@/consts';
import { AppShell } from '@/shell/app-shell';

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

const spacesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/spaces',
  component: lazyRouteComponent(() => import('@/routes/spaces'), 'SpacesRoute'),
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

const machinesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/machines',
  component: lazyRouteComponent(() => import('@/routes/machines'), 'MachinesRoute'),
});

const providersRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/providers',
  component: lazyRouteComponent(() => import('@/routes/providers'), 'ProvidersRoute'),
});

const serversRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/servers',
  component: lazyRouteComponent(() => import('@/routes/servers'), 'ServersRoute'),
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([
    appRoute.addChildren([
      indexRoute,
      spacesRoute,
      spaceRoute,
      spaceSettingsRoute,
      taskRoute,
      machinesRoute,
      providersRoute,
      serversRoute,
    ]),
  ]),
  defaultPreload: 'intent',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
