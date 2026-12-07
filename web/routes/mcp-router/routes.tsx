// The Tools area: pages over mcp-router, under /mcp-router.
import { type AnyRoute, createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { validateServerSearch, validateServersSearch, validateWorkspaceSearch } from '@/tools/server-tabs';
import { UpstreamGate } from '@/upstreams/upstream-gate';

/**
 * Builds the area's routes.
 *
 * @param parent - The signed-in shell's route.
 * @returns The area's route, with its pages.
 */
export function mcpRouterRoutes<TParent extends AnyRoute>(parent: TParent) {
  const area = createRoute({
    getParentRoute: () => parent,
    path: '/mcp-router',
    component: () => <UpstreamGate upstream="mcp-router" />,
  });
  return area.addChildren([
    createRoute({
      getParentRoute: () => area,
      path: '/servers',
      validateSearch: validateServersSearch,
      component: lazyRouteComponent(() => import('./servers'), 'ServersRoute'),
    }),
    createRoute({
      getParentRoute: () => area,
      path: '/servers/$serverId',
      validateSearch: validateServerSearch,
      component: lazyRouteComponent(() => import('./server'), 'ServerRoute'),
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
  ]);
}
