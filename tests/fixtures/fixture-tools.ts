import { type CallToolResult, createMcpServer, type McpServer } from '@cubicecho/mcp-host';
import { z } from 'zod';

// The tools both fixture servers offer, so a test can tell from a call which server answered it.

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
 * Builds a fixture server's factory: `echo` answers `<who>: <text>`, and `secret` answers the value it was given at
 * start, so a test can see the sealed env or headers arrive.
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
    },
  });
}
