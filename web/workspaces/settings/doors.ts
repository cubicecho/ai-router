/** A workspace's two doors, as an app is pointed at them. */
export interface WorkspaceDoorUrls {
  /** OpenAI's chat completions and model list. */
  models: string;
  /** The workspace's MCP endpoint. */
  tools: string;
}

/**
 * Builds a workspace's door URLs.
 *
 * @param origin - Where the app is: such as `http://ai-router.lan:3000`, with no slash at the end.
 * @param slug - The workspace's slug.
 * @returns `<origin>/s/<slug>/v1` and `<origin>/s/<slug>/mcp`.
 */
export function workspaceDoorUrls(origin: string, slug: string): WorkspaceDoorUrls {
  const base = `${origin.replace(/\/+$/, '')}/s/${encodeURIComponent(slug)}`;
  return { models: `${base}/v1`, tools: `${base}/mcp` };
}
