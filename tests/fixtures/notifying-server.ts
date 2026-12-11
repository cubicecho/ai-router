import {
  createMcpServer,
  LEGACY_PROTOCOL_VERSIONS,
  McpServer,
  ProtocolEra,
  type ServerCapabilities,
} from '@cubicecho/mcp-host';
import { StdioServerTransport, serveStdio } from '@cubicecho/mcp-host/stdio';
import { z } from 'zod';
import { HELD_TOOL, LEGACY_FLAG, NOTIFYING_LOGGER, NOTIFYING_URI } from './notifying-tools.ts';

// A command server that tells its client things unasked: `node tests/fixtures/notifying-server.ts [--legacy]`. Its
// tools add a tool, a prompt or a resource (so the server sends that list's `list_changed`), mark a resource updated,
// and log a line. With `--legacy` it speaks only the 2025 protocol, as a server that predates 2026-07-28 does: the only
// era a client can set its log level on, and the one whose resources are subscribed with `resources/subscribe`; its
// `held` tool answers what it was subscribed to and the level it was set to.

/** What the server declares: every list changes, its resources take subscriptions, and it logs. */
const CAPABILITIES: ServerCapabilities = {
  tools: { listChanged: true },
  prompts: { listChanged: true },
  resources: { listChanged: true, subscribe: true },
  logging: {},
};

/** How many things the tools have added, so each one has a name of its own. */
let added = 0;
/** The URIs a 2025-era client has subscribed to, and the log level it set last. */
const held: { uris: Set<string>; level: string | null } = { uris: new Set(), level: null };

/**
 * Registers the fixture's tools, its first prompt and resource, and (for the 2025 protocol) the subscription methods.
 * Each list has an entry before the connection opens, since the SDK declares a list's capability with its first entry.
 *
 * @param server - The instance.
 * @param isLegacy - Whether it serves the 2025 protocol, where a client subscribes with `resources/subscribe`.
 */
function register(server: McpServer, isLegacy: boolean): void {
  server.server.registerCapabilities(CAPABILITIES);
  server.registerTool(
    'add_tool',
    { description: 'Adds a tool, so the tool list changes.', inputSchema: z.object({}) },
    async () => {
      added += 1;
      server.registerTool(`added_${added}`, { description: 'Added.', inputSchema: z.object({}) }, async () => ({
        content: [{ type: 'text', text: 'added' }],
      }));
      return { content: [{ type: 'text', text: `added_${added}` }] };
    },
  );
  server.registerTool(
    'add_prompt',
    { description: 'Adds a prompt, so the prompt list changes.', inputSchema: z.object({}) },
    async () => {
      added += 1;
      server.registerPrompt(`added_${added}`, { description: 'Added.' }, () => ({ messages: [] }));
      return { content: [{ type: 'text', text: `added_${added}` }] };
    },
  );
  server.registerTool(
    'add_resource',
    { description: 'Adds a resource, so the resource list changes.', inputSchema: z.object({}) },
    async () => {
      added += 1;
      const uri = `${NOTIFYING_URI}/added_${added}`;
      server.registerResource(`added_${added}`, uri, {}, async () => ({ contents: [{ uri, text: 'added' }] }));
      return { content: [{ type: 'text', text: uri }] };
    },
  );
  server.registerTool(
    'touch',
    { description: 'Marks the notes resource updated.', inputSchema: z.object({}) },
    async () => {
      await server.server.sendResourceUpdated({ uri: NOTIFYING_URI });
      return { content: [{ type: 'text', text: 'touched' }] };
    },
  );
  server.registerTool(
    'log',
    {
      description: 'Logs a line at a level.',
      inputSchema: z.object({ level: z.enum(['debug', 'info', 'warning', 'error']), text: z.string() }),
    },
    async ({ level, text }) => {
      await server.sendLoggingMessage({ level, logger: NOTIFYING_LOGGER, data: text });
      return { content: [{ type: 'text', text: 'logged' }] };
    },
  );
  server.registerResource('notes', NOTIFYING_URI, {}, async () => ({
    contents: [{ uri: NOTIFYING_URI, text: 'notes' }],
  }));
  server.registerPrompt('hello', { description: 'Says hello.' }, () => ({ messages: [] }));
  if (isLegacy) {
    // Kept for `held` to answer. Every update and line is sent whatever was asked: the client is the one that sorts.
    server.server.setRequestHandler('resources/subscribe', ({ params }) => {
      held.uris.add(params.uri);
      return {};
    });
    server.server.setRequestHandler('resources/unsubscribe', ({ params }) => {
      held.uris.delete(params.uri);
      return {};
    });
    server.server.setRequestHandler('logging/setLevel', ({ params }) => {
      held.level = params.level;
      return {};
    });
    server.registerTool(
      HELD_TOOL,
      { description: 'Answers the URIs subscribed to and the log level set.', inputSchema: z.object({}) },
      async () => ({ content: [{ type: 'text', text: JSON.stringify({ uris: [...held.uris], level: held.level }) }] }),
    );
  }
}

if (process.argv.includes(LEGACY_FLAG)) {
  const server = new McpServer(
    { name: 'fixture-notifying', version: '1.0.0' },
    { supportedProtocolVersions: [...LEGACY_PROTOCOL_VERSIONS] },
  );
  register(server, true);
  await server.connect(new StdioServerTransport());
} else {
  serveStdio(
    createMcpServer({
      name: 'fixture-notifying',
      version: '1.0.0',
      register: (server, request) => register(server, request.era === ProtocolEra.Legacy),
    }),
  );
}
