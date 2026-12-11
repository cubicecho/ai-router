import { createRootRoute, createRoute, createRouter, lazyRouteComponent, redirect } from '@tanstack/react-router';
import { listSearchOf } from '@/lib/search';
import { AppShell } from '@/shell/app-shell';
import { FIRST_SETTINGS_TAB, MOVED_TO_SETTINGS, OLD_WORKSPACE_LISTS, SETTINGS_PATH } from '@/shell/nav';

const rootRoute = createRootRoute();

/** Every page, inside the shell. */
const appRoute = createRoute({ getParentRoute: () => rootRoute, id: 'app', component: AppShell });

const indexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  // A component, not a redirect in `beforeLoad`: where it goes hangs on the parts the shell read.
  component: lazyRouteComponent(() => import('@/routes/home'), 'HomeRoute'),
});

/** A workspace: its tabs, each a child route at its own URL. */
const workspaceRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/workspaces/$slug',
  component: lazyRouteComponent(() => import('@/routes/workspace-settings'), 'WorkspaceSettingsRoute'),
});

const workspaceConnectRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: '/',
  component: lazyRouteComponent(() => import('@/routes/workspace-tabs'), 'WorkspaceConnectTab'),
});

const workspaceModelsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'models',
  component: lazyRouteComponent(() => import('@/routes/workspace-tabs'), 'WorkspaceModelsTab'),
});

const workspaceMcpServersRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'mcp-servers',
  component: lazyRouteComponent(() => import('@/routes/workspace-tabs'), 'WorkspaceMcpServersTab'),
});

const workspaceWorkersRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'workers',
  component: lazyRouteComponent(() => import('@/routes/workspace-tabs'), 'WorkspaceWorkersTab'),
});

const workspaceGeneralRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'general',
  component: lazyRouteComponent(() => import('@/routes/workspace-tabs'), 'WorkspaceGeneralTab'),
});

/** Where a workspace's settings were while its page listed its tasks, kept for links and bookmarks. */
const oldWorkspaceSettingsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'settings',
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/workspaces/$slug', params, replace: true });
  },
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

const generalRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: 'general',
  component: lazyRouteComponent(() => import('@/routes/general'), 'GeneralRoute'),
});

const providersRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: 'providers',
  validateSearch: listSearchOf,
  component: lazyRouteComponent(() => import('@/routes/providers'), 'ProvidersRoute'),
});

const poolsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: 'pools',
  component: lazyRouteComponent(() => import('@/routes/pools'), 'PoolsRoute'),
});

const serversRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: 'servers',
  validateSearch: listSearchOf,
  component: lazyRouteComponent(() => import('@/routes/servers'), 'ServersRoute'),
});

/** One server's page: what it offers, to try by hand. Under Settings, so the MCP servers tab stays chosen. */
const serverDetailRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: 'servers/$id',
  component: lazyRouteComponent(() => import('@/routes/server-detail'), 'ServerDetailRoute'),
});

const machinesRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: 'machines',
  validateSearch: listSearchOf,
  component: lazyRouteComponent(() => import('@/routes/machines'), 'MachinesRoute'),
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

/** The old lists of workspaces, which send a person home: the sidebar lists them now. */
const oldWorkspaceListRoutes = OLD_WORKSPACE_LISTS.map((path) =>
  createRoute({
    getParentRoute: () => appRoute,
    path,
    beforeLoad: () => {
      throw redirect({ to: '/', replace: true });
    },
  }),
);

export const router = createRouter({
  routeTree: rootRoute.addChildren([
    appRoute.addChildren([
      indexRoute,
      workspaceRoute.addChildren([
        workspaceConnectRoute,
        workspaceModelsRoute,
        workspaceMcpServersRoute,
        workspaceWorkersRoute,
        workspaceGeneralRoute,
        oldWorkspaceSettingsRoute,
      ]),
      settingsRoute.addChildren([
        settingsIndexRoute,
        generalRoute,
        providersRoute,
        poolsRoute,
        serversRoute,
        serverDetailRoute,
        machinesRoute,
      ]),
      ...movedRoutes,
      ...oldWorkspaceListRoutes,
    ]),
  ]),
  defaultPreload: 'intent',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
