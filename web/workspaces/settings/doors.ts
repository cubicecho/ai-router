/** A runner, as far as its agent's name needs it. */
export interface AgentRunner {
  name: string;
  isDefault: boolean;
}

/** One of the workspace's agents, as `/agents` names it. */
export interface WorkspaceAgent<R extends AgentRunner = AgentRunner> {
  /** The model name an app asks `/agents` for: `<slug>` for the default runner, `<slug>/<runner>` for each. */
  name: string;
  /** The runner it runs on. */
  runner: R;
  /** Whether it is the bare `<slug>`, the default runner's second name. */
  isDefault: boolean;
}

/** A workspace's doors, as an app is pointed at them. */
export interface WorkspaceDoors<R extends AgentRunner = AgentRunner> {
  /** The workspace's tools: MCP over Streamable HTTP. */
  tools: string;
  /** OpenAI's base URL for every workspace's agents. */
  agentsBase: string;
  /** The workspace's agents: the default runner's bare name first, then every runner's own. */
  agents: WorkspaceAgent<R>[];
}

/**
 * Builds a workspace's doors.
 *
 * @typeParam R - The runner type, carried through to each agent.
 * @param origin - Where the app is: such as `http://ai-router.lan:3000`, a slash at the end or not.
 * @param slug - The workspace's slug.
 * @param runners - Its runners.
 * @returns `<origin>/mcp/w/<slug>`, `<origin>/agents`, and the agents' names.
 */
export function workspaceDoors<R extends AgentRunner>(
  origin: string,
  slug: string,
  runners: readonly R[],
): WorkspaceDoors<R> {
  const base = origin.replace(/\/+$/, '');
  const defaultRunner = runners.find((runner) => runner.isDefault);
  const named = runners.map((runner) => ({ name: `${slug}/${runner.name}`, runner, isDefault: false }));
  return {
    tools: `${base}/mcp/w/${encodeURIComponent(slug)}`,
    agentsBase: `${base}/agents`,
    agents: defaultRunner === undefined ? named : [{ name: slug, runner: defaultRunner, isDefault: true }, ...named],
  };
}
