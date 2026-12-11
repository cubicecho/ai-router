import { claudeCodeCommand, modelsSnippets, toolsSnippets } from '../../../web/workspaces/settings/connect-snippets.ts';

const MODELS = 'http://ai-router.lan:3000/v1';
const TOOLS = 'http://ai-router.lan:3000/mcp/w/home';

/**
 * One snippet's text, by its tab.
 *
 * @param snippets - The tabs.
 * @param value - The tab's value.
 * @returns Its content.
 */
function contentOf(snippets: readonly { value: string; content: string }[], value: string): string {
  const snippet = snippets.find((each) => each.value === value);
  if (snippet === undefined) {
    throw new Error(`No ${value} snippet.`);
  }
  return snippet.content;
}

describe('modelsSnippets', () => {
  const snippets = modelsSnippets(MODELS);

  it('offers Environment, curl and Python, in that order', () => {
    expect(snippets.map((snippet) => snippet.title)).toEqual(['Environment', 'curl', 'Python']);
  });

  it('points each at /v1', () => {
    expect(contentOf(snippets, 'env')).toContain(`OPENAI_BASE_URL=${MODELS}`);
    expect(contentOf(snippets, 'curl')).toBe(`curl ${MODELS}/models`);
    expect(contentOf(snippets, 'python')).toContain(`base_url="${MODELS}"`);
  });
});

describe('claudeCodeCommand', () => {
  it('adds the URL to Claude Code over HTTP, under the label', () => {
    expect(claudeCodeCommand(TOOLS, 'ai-router-home')).toBe(`claude mcp add --transport http ai-router-home ${TOOLS}`);
  });
});

describe('toolsSnippets', () => {
  const snippets = toolsSnippets(TOOLS, 'ai-router-home');

  it('offers Claude Code, .mcp.json, OpenCode and curl, in that order', () => {
    expect(snippets.map((snippet) => snippet.title)).toEqual(['Claude Code', '.mcp.json', 'OpenCode', 'curl']);
  });

  it('adds the server to Claude Code over HTTP under its label', () => {
    expect(contentOf(snippets, 'claude-code')).toBe(`claude mcp add --transport http ai-router-home ${TOOLS}`);
  });

  it('writes the JSON configs as JSON, with no key', () => {
    expect(JSON.parse(contentOf(snippets, 'mcp-json'))).toEqual({
      mcpServers: { 'ai-router-home': { type: 'http', url: TOOLS } },
    });
    expect(JSON.parse(contentOf(snippets, 'opencode')).mcp['ai-router-home']).toEqual({
      type: 'remote',
      url: TOOLS,
      enabled: true,
    });
  });

  it('lists the tools with curl', () => {
    expect(contentOf(snippets, 'curl')).toContain(`curl -X POST ${TOOLS}`);
    expect(contentOf(snippets, 'curl')).toContain('"method":"tools/list"');
  });
});
