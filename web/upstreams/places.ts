import { Activity, Bot, Info, KeyRound, Layers, Monitor, Plug, Server } from '@/components/ui/icons';
import type { UpstreamId } from '@/lib/upstreams';

/** One of the sidebar's places. */
export interface Place {
  to: string;
  label: string;
  icon: typeof Bot;
}

/** The overview, above the areas. */
export const OVERVIEW_PLACE: Place = { to: '/overview', label: 'Overview', icon: Info };

/** Each area's places, in the sidebar's order. The first is the page the area opens on. */
export const UPSTREAM_PLACES: Readonly<Record<UpstreamId, readonly [Place, ...Place[]]>> = Object.freeze({
  'agent-router': [
    { to: '/agent-router/agents', label: 'Agents', icon: Bot },
    { to: '/agent-router/runs', label: 'Runs', icon: Activity },
    { to: '/agent-router/workspaces', label: 'Workspaces', icon: KeyRound },
    { to: '/agent-router/workers', label: 'Workers', icon: Monitor },
    { to: '/agent-router/providers', label: 'Providers', icon: Server },
  ],
  'llm-router': [
    { to: '/llm-router/providers', label: 'Providers', icon: Server },
    { to: '/llm-router/pools', label: 'Pools', icon: Layers },
    { to: '/llm-router/workspaces', label: 'Workspaces', icon: KeyRound },
    { to: '/llm-router/usage', label: 'Usage', icon: Activity },
  ],
  'mcp-router': [
    { to: '/mcp-router/servers', label: 'Servers', icon: Plug },
    { to: '/mcp-router/workspaces', label: 'Workspaces', icon: KeyRound },
  ],
});

/**
 * The page an area opens on.
 *
 * @param upstream - The area's upstream.
 * @returns Its first place's path.
 */
export function areaHomeOf(upstream: UpstreamId): string {
  const [home] = UPSTREAM_PLACES[upstream];
  return home.to;
}
