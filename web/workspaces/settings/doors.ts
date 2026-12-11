import { APP_NAME } from '@/consts';

/** A runner, as far as its agent's name needs it. */
export interface AgentRunner {
  name: string;
}

/** One of the workspace's agents, as root `/mcp` names it. */
export interface WorkspaceAgent<R extends AgentRunner = AgentRunner> {
  /** The name `run_agent` is given: `<slug>/<runner>`. */
  name: string;
  /** The runner it runs on. */
  runner: R;
}

/** A workspace's doors, as an app is pointed at them. */
export interface WorkspaceDoors<R extends AgentRunner = AgentRunner> {
  /** Every provider's models: OpenAI's base URL, the app's and not the workspace's. */
  models: string;
  /** The workspace's tools: MCP over Streamable HTTP. */
  tools: string;
  /** What an MCP client files the workspace's tools under: `ai-router-<slug>`. */
  toolsLabel: string;
  /** Every workspace's agents: MCP over Streamable HTTP, with `list_agents` and `run_agent`. */
  agentTools: string;
  /** The workspace's agents: one per runner. */
  agents: WorkspaceAgent<R>[];
}

/** The management API as MCP tools, as an MCP client is pointed at it. */
export interface AdminDoor {
  /** `/admin/mcp`: MCP over Streamable HTTP. */
  url: string;
  /** What an MCP client files it under: `ai-router-admin`. */
  label: string;
}

/**
 * Drops the slashes at the end of an origin.
 *
 * @param origin - Where the app is, a slash at the end or not.
 * @returns The origin without them.
 */
function baseOf(origin: string): string {
  return origin.replace(/\/+$/, '');
}

/**
 * Builds the management door.
 *
 * @param origin - Where the app is: such as `http://ai-router.lan:3000`, a slash at the end or not.
 * @returns `<origin>/admin/mcp` with its label.
 */
export function adminDoor(origin: string): AdminDoor {
  return { url: `${baseOf(origin)}/admin/mcp`, label: `${APP_NAME}-admin` };
}

/**
 * Builds a workspace's doors.
 *
 * @typeParam R - The runner type, carried through to each agent.
 * @param origin - Where the app is: such as `http://ai-router.lan:3000`, a slash at the end or not.
 * @param slug - The workspace's slug.
 * @param runners - Its runners.
 * @returns `<origin>/v1`, `<origin>/mcp/w/<slug>` with its label, root `<origin>/mcp`, and the agents' names.
 */
export function workspaceDoors<R extends AgentRunner>(
  origin: string,
  slug: string,
  runners: readonly R[],
): WorkspaceDoors<R> {
  const base = baseOf(origin);
  return {
    models: `${base}/v1`,
    tools: `${base}/mcp/w/${encodeURIComponent(slug)}`,
    toolsLabel: `${APP_NAME}-${slug}`,
    agentTools: `${base}/mcp`,
    agents: runners.map((runner) => ({ name: `${slug}/${runner.name}`, runner })),
  };
}
