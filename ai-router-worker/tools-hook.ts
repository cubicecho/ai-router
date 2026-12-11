// A Claude Code UserPromptSubmit hook: searches a workspace's tools door, in loader mode, with the prompt, and adds the
// best matches to the session's context before its first turn, so the model can go straight to `call_tool`.
//
//   node ai-router-worker/tools-hook.ts --url http://ai-router.lan/mcp/w/<workspace> [--mode load|list] [--limit 5]
//
// It fails open: a door that is down, slow or not in loader mode adds nothing, and the prompt goes on as it was.
import { parseArgs } from 'node:util';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { z } from 'zod';

/** What the hook does unless told otherwise. */
const TOOLS_HOOK_DEFAULTS = {
  /** `load` gives each match's definition, so no `load_tools` call is needed; `list` gives names and descriptions. */
  mode: 'load',
  /** How many tools to add. */
  limit: 5,
  /** How long the door may take, connecting and searching, before the hook gives up and adds nothing. */
  timeoutMs: 3000,
} as const;

/** The door's search tool, as `server/tools/loader-offer.ts` names it. */
const SEARCH_TOOLS = 'search_tools';

const hookInput = z.looseObject({ prompt: z.string() });

/**
 * Searches the door with the prompt.
 *
 * @param url - The door.
 * @param prompt - The person's prompt.
 * @param options - How many tools, and whether with their definitions.
 * @returns The search's text, or undefined when it found nothing.
 */
async function search(
  url: string,
  prompt: string,
  { limit, schemas, signal }: { limit: number; schemas: boolean; signal: AbortSignal },
): Promise<string | undefined> {
  const client = new Client({ name: '@cubicecho/ai-router-tools-hook', version: '1.0.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url)), { signal });
    const result = await client.callTool(
      { name: SEARCH_TOOLS, arguments: { query: prompt, limit, detail: schemas ? 'full' : 'summary' } },
      { signal },
    );
    const isAnswer = 'content' in result && result.isError !== true;
    const text = isAnswer ? result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n') : '';
    const isMatch = text.length > 0 && text.startsWith('No tool matches') === false;
    return isMatch ? text : undefined;
  } finally {
    await client.close();
  }
}

/**
 * Reads the hook's input, searches, and prints what Claude Code adds to the context.
 *
 * @returns The exit code: 0 always once the arguments are good, so a failed search never blocks the prompt.
 */
async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      url: { type: 'string' },
      mode: { type: 'string', default: TOOLS_HOOK_DEFAULTS.mode },
      limit: { type: 'string', default: String(TOOLS_HOOK_DEFAULTS.limit) },
      timeout: { type: 'string', default: String(TOOLS_HOOK_DEFAULTS.timeoutMs) },
    },
  });
  if (values.url === undefined || ['load', 'list'].includes(values.mode) === false) {
    console.error('Usage: tools-hook.ts --url <tools door> [--mode load|list] [--limit <n>] [--timeout <ms>]');
    return 1;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk as Buffer);
  }
  const input = hookInput.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
  if (input.success === false) {
    return 0;
  }
  try {
    const found = await search(values.url, input.data.prompt, {
      limit: Number(values.limit),
      schemas: values.mode === 'load',
      signal: AbortSignal.timeout(Number(values.timeout)),
    });
    if (found !== undefined) {
      const additionalContext = `Tools from ${values.url} that may fit this request, best first. Call them with the \`call_tool\` tool of that MCP server, by name.\n\n${found}`;
      console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } }));
    }
  } catch (error) {
    console.error(
      `tools-hook: added nothing, as the search failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return 0;
}

process.exitCode = await main();
