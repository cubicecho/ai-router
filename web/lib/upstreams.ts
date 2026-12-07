// The three deployments the UI sits over. The server names them the same way (`server/upstreams.ts`), and a request
// to one goes to `/api/<id>/graphql`.

/** The upstreams, in the sidebar's order. */
export const UPSTREAM_IDS = ['agent-router', 'llm-router', 'mcp-router'] as const;

/** One upstream's id. */
export type UpstreamId = (typeof UPSTREAM_IDS)[number];

/** What each upstream gives the UI, for its area's heading and the overview. */
export const UPSTREAM_AREAS: Readonly<Record<UpstreamId, { area: string; summary: string }>> = Object.freeze({
  'agent-router': { area: 'Agents', summary: 'Agents, their revisions, runs, workspaces, keys and workers.' },
  'llm-router': { area: 'Models', summary: 'Model servers, pools that spread one model across several, and usage.' },
  'mcp-router': {
    area: 'Tools',
    summary: 'MCP servers, installed and run for you, and the workspaces that group them.',
  },
});

/** The server's door to an upstream. */
export function upstreamEndpoint(upstream: UpstreamId): string {
  return `/api/${upstream}/graphql`;
}
