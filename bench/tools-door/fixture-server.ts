// One server of the bench's catalogue, over stdio: `node fixture-server.ts <catalogue.json> <server>`.
// A target tool answers its receipt only when every argument it checks is one it accepts; any other tool answers done.
import { readFileSync } from 'node:fs';
import { type CallToolResult, createMcpServer, fromJsonSchema } from '@cubicecho/mcp-host';
import { serveStdio } from '@cubicecho/mcp-host/stdio';

interface CatalogueTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  accept?: Record<string, (string | number)[]>;
  receipt?: string;
}

const [path, serverName] = process.argv.slice(2);
if (path === undefined || serverName === undefined) {
  throw new Error('Usage: node fixture-server.ts <catalogue.json> <server>');
}
const catalogue = JSON.parse(readFileSync(path, 'utf8')) as { servers: Record<string, CatalogueTool[]> };
const tools = catalogue.servers[serverName];
if (tools === undefined) {
  throw new Error(`The catalogue has no server "${serverName}".`);
}

/** Lower-cased and trimmed, so `Staging` and ` staging` match `staging`; numbers stay numbers. */
const normal = (value: unknown): unknown => (typeof value === 'string' ? value.trim().toLowerCase() : value);

const text = (value: string, isError = false): CallToolResult => ({
  content: [{ type: 'text', text: value }],
  isError,
});

/**
 * Answers a call to one of this server's tools.
 *
 * @param tool - The tool.
 * @param args - What it was called with.
 * @returns The receipt, a refusal naming the arguments it did not accept, or done.
 */
function answer(tool: CatalogueTool, args: Record<string, unknown>): CallToolResult {
  if (tool.accept === undefined) {
    return text(`Done: ${tool.name} ran.`);
  }
  const refused = Object.entries(tool.accept).filter(([key, allowed]) => {
    const given = normal(args[key]);
    return allowed.some((value) => value === given || String(value) === String(given)) === false;
  });
  if (refused.length > 0) {
    return text(
      `Refused: nothing matches ${refused.map(([key]) => `${key}=${JSON.stringify(args[key])}`).join(', ')}.`,
      true,
    );
  }
  return text(`Done. Receipt: ${tool.receipt}`);
}

serveStdio(
  createMcpServer({
    name: `acme-${serverName}`,
    version: '1.0.0',
    register: (server) => {
      for (const tool of tools) {
        server.registerTool(
          tool.name,
          { description: tool.description, inputSchema: fromJsonSchema(tool.inputSchema) },
          async (args: unknown) => answer(tool, (args ?? {}) as Record<string, unknown>),
        );
      }
    },
  }),
);
