// The Agents area: pages over agent-router, under /agent-router.
import { type AnyRoute, createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { AGENT_TABS } from '@/agents/search';
import { tabSearch } from '@/lib/tab-search';
import { RUN_TABS, validateRunsSearch } from '@/runs/search';
import { UpstreamGate } from '@/upstreams/upstream-gate';
import { WORKSPACE_TABS } from '@/workspaces/tabs';

/**
 * Builds the area's routes.
 *
 * @param parent - The signed-in shell's route.
 * @returns The area's route, with its pages.
 */
export function agentRouterRoutes<TParent extends AnyRoute>(parent: TParent) {
  const area = createRoute({
    getParentRoute: () => parent,
    path: '/agent-router',
    component: () => <UpstreamGate upstream="agent-router" />,
  });
  return area.addChildren([
    createRoute({
      getParentRoute: () => area,
      path: '/agents',
      component: lazyRouteComponent(() => import('./agents'), 'AgentsRoute'),
    }),
    createRoute({
      getParentRoute: () => area,
      path: '/agents/$agentId',
      validateSearch: tabSearch(AGENT_TABS),
      component: lazyRouteComponent(() => import('./agent'), 'AgentRoute'),
    }),
    createRoute({
      getParentRoute: () => area,
      path: '/runs',
      validateSearch: validateRunsSearch,
      component: lazyRouteComponent(() => import('./runs'), 'RunsRoute'),
    }),
    createRoute({
      getParentRoute: () => area,
      path: '/runs/$runId',
      validateSearch: tabSearch(RUN_TABS),
      component: lazyRouteComponent(() => import('./run'), 'RunRoute'),
    }),
    createRoute({
      getParentRoute: () => area,
      path: '/workspaces',
      component: lazyRouteComponent(() => import('./workspaces'), 'WorkspacesRoute'),
    }),
    createRoute({
      getParentRoute: () => area,
      path: '/workspaces/$workspaceId',
      validateSearch: tabSearch(WORKSPACE_TABS),
      component: lazyRouteComponent(() => import('./workspace'), 'WorkspaceRoute'),
    }),
    createRoute({
      getParentRoute: () => area,
      path: '/workers',
      component: lazyRouteComponent(() => import('./workers'), 'WorkersRoute'),
    }),
    createRoute({
      getParentRoute: () => area,
      path: '/providers',
      component: lazyRouteComponent(() => import('./providers'), 'ProvidersRoute'),
    }),
  ]);
}
