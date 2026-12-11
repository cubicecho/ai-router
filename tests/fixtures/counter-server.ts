import { createMcpServer } from '@cubicecho/mcp-host';
import { serveStdio } from '@cubicecho/mcp-host/stdio';
import { z } from 'zod';

// A command server that keeps state per connection, as a browser server keeps a page: `node
// tests/fixtures/counter-server.ts`. Each child is one connection, and `count` answers how many times this child was
// called.

let count = 0;

serveStdio(
  createMcpServer({
    name: 'fixture-counter',
    version: '1.0.0',
    register: (server) => {
      server.registerTool(
        'count',
        { description: 'Counts its calls on this connection.', inputSchema: z.object({}) },
        async () => {
          count += 1;
          return { content: [{ type: 'text', text: String(count) }] };
        },
      );
    },
  }),
);
