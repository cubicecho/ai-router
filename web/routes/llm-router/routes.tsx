// The Models area: pages over llm-router, under /llm-router.
import { type AnyRoute, createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { validatePoolSearch, validateProviderSearch, validateWorkspaceSearch } from '@/models/tabs';
import { UpstreamGate } from '@/upstreams/upstream-gate';

/**
 * Builds the area's routes.
 *
 * @param parent - The signed-in shell's route.
 * @returns The area's route, with its pages.
 */
export function llmRouterRoutes<TParent extends AnyRoute>(parent: TParent) {
  const area = createRoute({
    getParentRoute: () => parent,
    path: '/llm-router',
    component: () => <UpstreamGate upstream="llm-router" />,
  });
  return area.addChildren([
    createRoute({
      getParentRoute: () => area,
      path: '/providers',
      component: lazyRouteComponent(() => import('./providers'), 'ProvidersRoute'),
    }),
    createRoute({
      getParentRoute: () => area,
      path: '/providers/$providerId',
      validateSearch: validateProviderSearch,
      component: lazyRouteComponent(() => import('./provider'), 'ProviderRoute'),
    }),
    createRoute({
      getParentRoute: () => area,
      path: '/pools',
      component: lazyRouteComponent(() => import('./pools'), 'PoolsRoute'),
    }),
    createRoute({
      getParentRoute: () => area,
      path: '/pools/$poolId',
      validateSearch: validatePoolSearch,
      component: lazyRouteComponent(() => import('./pool'), 'PoolRoute'),
    }),
    createRoute({
      getParentRoute: () => area,
      path: '/workspaces',
      component: lazyRouteComponent(() => import('./workspaces'), 'WorkspacesRoute'),
    }),
    createRoute({
      getParentRoute: () => area,
      path: '/workspaces/$workspaceId',
      validateSearch: validateWorkspaceSearch,
      component: lazyRouteComponent(() => import('./workspace'), 'WorkspaceRoute'),
    }),
    createRoute({
      getParentRoute: () => area,
      path: '/usage',
      component: lazyRouteComponent(() => import('./usage'), 'UsageRoute'),
    }),
  ]);
}
