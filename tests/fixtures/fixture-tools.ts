import { type CallToolResult, createMcpServer, type McpServer, ResourceTemplate } from '@cubicecho/mcp-host';
import { z } from 'zod';

// The tools, prompt and resources both fixture servers offer, so a test can tell from an answer which server gave it.

/** The fixture's one resource. */
export const NOTES_URI = 'fixture://notes';

/**
 * Answers with one line of text.
 *
 * @param text - The text.
 * @returns The result.
 */
function textResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] };
}

/**
 * Builds a fixture server's factory: `echo` answers `<who>: <text>`, `secret` answers the value it was given at
 * start, so a test can see the sealed env or headers arrive, and `link` answers a link to {@link NOTES_URI} and the
 * notes embedded. The prompt `greet` and the resources `fixture://notes` and `fixture://notes/{id}` answer with
 * `<who>` in them too.
 *
 * @param who - Which fixture this is, put before every echo.
 * @param secret - Reads the secret the fixture was started with.
 * @returns The factory.
 */
export function fixtureServer(who: string, secret: () => string) {
  return createMcpServer({
    name: `fixture-${who}`,
    version: '1.0.0',
    register: (server: McpServer) => {
      server.registerTool(
        'echo',
        { description: 'Echoes its text.', inputSchema: z.object({ text: z.string() }) },
        async ({ text }) => textResult(`${who}: ${text}`),
      );
      server.registerTool(
        'secret',
        { description: 'Answers the secret it was given.', inputSchema: z.object({}) },
        async () => textResult(secret()),
      );
      server.registerTool(
        'link',
        { description: 'Links to the notes, and embeds them.', inputSchema: z.object({}) },
        async () => ({
          content: [
            { type: 'resource_link', uri: NOTES_URI, name: 'notes' },
            { type: 'resource', resource: { uri: NOTES_URI, text: `${who} notes` } },
          ],
        }),
      );
      server.registerPrompt(
        'greet',
        { description: 'Greets someone.', argsSchema: z.object({ name: z.string() }) },
        ({ name }) => ({ messages: [{ role: 'user', content: { type: 'text', text: `${who} greets ${name}` } }] }),
      );
      server.registerResource('notes', NOTES_URI, { mimeType: 'text/plain' }, async (uri) => ({
        contents: [{ uri: uri.href, text: `${who} notes` }],
      }));
      server.registerResource(
        'note',
        new ResourceTemplate(`${NOTES_URI}/{id}`, { list: undefined }),
        { mimeType: 'text/plain' },
        async (uri, { id }) => ({ contents: [{ uri: uri.href, text: `${who} note ${String(id)}` }] }),
      );
    },
  });
}
