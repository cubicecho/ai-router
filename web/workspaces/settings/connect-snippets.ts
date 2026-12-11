// What the Connect card offers to paste into a client, one builder per tab. There is no key: the app has no auth, so no
// snippet carries one, and an OpenAI client that insists on a key is given a word it ignores.

import { JSON_INDENT } from '@/consts';

/** One snippet, as a tab shows it. */
export interface Snippet {
  /** The tab's value. */
  value: string;
  /** The tab's name, and the block's title. */
  title: string;
  /** The block's language, drawn muted after the title. */
  language: string;
  /** The text to paste. */
  content: string;
}

/** What an OpenAI client is given as its key, which `/v1` never reads. */
const UNUSED_KEY = 'unused';

/** A model name for the snippets that call one, for the reader to replace. */
const EXAMPLE_MODEL = '<provider>/<model>';

/**
 * The snippets that point an OpenAI client at `/v1`.
 *
 * @param modelsUrl - The `/v1` base URL.
 * @returns Environment, curl and Python (openai) snippets.
 */
export function modelsSnippets(modelsUrl: string): Snippet[] {
  return [
    {
      value: 'env',
      title: 'Environment',
      language: 'bash',
      content: [`export OPENAI_BASE_URL=${modelsUrl}`, `export OPENAI_API_KEY=${UNUSED_KEY}`].join('\n'),
    },
    { value: 'curl', title: 'curl', language: 'bash', content: `curl ${modelsUrl}/models` },
    {
      value: 'python',
      title: 'Python',
      language: 'python',
      content: [
        'from openai import OpenAI',
        '',
        `client = OpenAI(base_url="${modelsUrl}", api_key="${UNUSED_KEY}")`,
        'answer = client.chat.completions.create(',
        `    model="${EXAMPLE_MODEL}",`,
        '    messages=[{"role": "user", "content": "Hello"}],',
        ')',
        'print(answer.choices[0].message.content)',
      ].join('\n'),
    },
  ];
}

/**
 * The command that adds an MCP server to Claude Code.
 *
 * @param url - The server's URL.
 * @param label - What Claude Code files it under.
 * @returns `claude mcp add` over HTTP.
 */
export function claudeCodeCommand(url: string, label: string): string {
  return `claude mcp add --transport http ${label} ${url}`;
}

/**
 * The snippets that point an MCP client at a workspace's tools.
 *
 * @param toolsUrl - The workspace's `/mcp/w/<slug>` URL.
 * @param label - What the client files the server under: `ai-router-<slug>`.
 * @returns Claude Code, `.mcp.json`, OpenCode and curl snippets.
 */
export function toolsSnippets(toolsUrl: string, label: string): Snippet[] {
  return [
    {
      value: 'claude-code',
      title: 'Claude Code',
      language: 'bash',
      content: claudeCodeCommand(toolsUrl, label),
    },
    {
      value: 'mcp-json',
      title: '.mcp.json',
      language: 'json',
      content: JSON.stringify({ mcpServers: { [label]: { type: 'http', url: toolsUrl } } }, null, JSON_INDENT),
    },
    {
      value: 'opencode',
      title: 'OpenCode',
      language: 'json',
      content: JSON.stringify(
        {
          $schema: 'https://opencode.ai/config.json',
          mcp: { [label]: { type: 'remote', url: toolsUrl, enabled: true } },
        },
        null,
        JSON_INDENT,
      ),
    },
    {
      value: 'curl',
      title: 'curl',
      language: 'bash',
      content: [
        `curl -X POST ${toolsUrl} \\`,
        '  -H "Content-Type: application/json" \\',
        '  -H "Accept: application/json, text/event-stream" \\',
        `  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
      ].join('\n'),
    },
  ];
}
