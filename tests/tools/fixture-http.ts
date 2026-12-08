import type { Server } from 'node:http';
import { createMcpHttpHandler, currentNodeRequest } from '@cubicecho/mcp-host';
import express from 'express';
import { fixtureServer } from '../fixtures/fixture-tools.ts';
import { portOf } from '../helpers.ts';

/** The header the HTTP fixture answers `secret` from. */
export const FIXTURE_HEADER = 'x-fixture-secret';

/** An HTTP fixture server, listening. */
export interface HttpFixture {
  /** Its MCP endpoint. */
  url: string;
  close: () => Promise<void>;
}

/**
 * Starts a url server for the tests on a free port: `echo` answers `http: <text>`, and `secret` answers the
 * {@link FIXTURE_HEADER} the request carried.
 *
 * @returns The fixture.
 */
export async function startHttpFixture(): Promise<HttpFixture> {
  const handler = createMcpHttpHandler(
    fixtureServer('http', () => String(currentNodeRequest()?.headers[FIXTURE_HEADER] ?? '(unset)')),
  );
  const app = express();
  app.all('/mcp', express.json(), handler);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  return {
    url: `http://127.0.0.1:${portOf(server)}/mcp`,
    close: async () => {
      await handler.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
