import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
} from '@tanstack/react-router';
import { AppShell } from '@/components/app-shell';
import { agentRouterRoutes } from '@/routes/agent-router/routes';
import { llmRouterRoutes } from '@/routes/llm-router/routes';
import { mcpRouterRoutes } from '@/routes/mcp-router/routes';

const rootRoute = createRootRoute({ component: Outlet });

/** The sign-in page: the provider's button, and why the last sign-in failed. */
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: (search: Record<string, unknown>): { error?: string; next?: string } => ({
    error: typeof search.error === 'string' ? search.error : undefined,
    // Only a path on this origin, so a crafted link cannot send a fresh session elsewhere.
    next: typeof search.next === 'string' && /^\/(?!\/)/.test(search.next) ? search.next : undefined,
  }),
  component: lazyRouteComponent(() => import('@/routes/login'), 'LoginRoute'),
});

/** Everything signed in, inside the shell, which sends a missing session to sign-in. */
const appRoute = createRoute({ getParentRoute: () => rootRoute, id: 'app', component: AppShell });

const indexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/overview' });
  },
});

const overviewRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/overview',
  component: lazyRouteComponent(() => import('@/routes/overview'), 'OverviewRoute'),
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([
    loginRoute,
    appRoute.addChildren([
      indexRoute,
      overviewRoute,
      agentRouterRoutes(appRoute),
      llmRouterRoutes(appRoute),
      mcpRouterRoutes(appRoute),
    ]),
  ]),
  defaultPreload: 'intent',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
