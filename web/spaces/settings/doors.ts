/** A space's two doors, as an app is pointed at them. */
export interface SpaceDoorUrls {
  /** OpenAI's chat completions and model list. */
  models: string;
  /** The space's MCP endpoint. */
  tools: string;
}

/**
 * Builds a space's door URLs.
 *
 * @param origin - Where the app is: such as `http://ai-router.lan:3000`, with no slash at the end.
 * @param slug - The space's slug.
 * @returns `<origin>/s/<slug>/v1` and `<origin>/s/<slug>/mcp`.
 */
export function spaceDoorUrls(origin: string, slug: string): SpaceDoorUrls {
  const base = `${origin.replace(/\/+$/, '')}/s/${encodeURIComponent(slug)}`;
  return { models: `${base}/v1`, tools: `${base}/mcp` };
}
