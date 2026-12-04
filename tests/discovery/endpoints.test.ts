import type { Server } from 'node:http';
import { DiscoveryMethod, DocumentFetchError, discoverServer } from '@cubicecho/mcp-discovery';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedAuthHost } from '../../server/auth/auth-host.ts';
import { version } from '../../server/core/config.ts';
import { HttpStatus } from '../../server/core/wire.ts';
import { AGENTS_MCP_PATH, announcedEndpoints, mdnsInstanceName } from '../../server/discovery/endpoints.ts';
import { createApp } from '../../server/http/app.ts';
import { closeTestDb, createTestAuth, createTestDb, createWorkspaceWithKey, portOf, type TestDb } from '../helpers.ts';

// What the router announces, and what a client that finds the announcement learns from the agents door, served by
// the app production runs over a real socket.

/** A workspace whose name must never show up in what the door says of itself. */
const WORKSPACE = 'secret-team';

let db: TestDb;
let server: Server;
let base: string;
let secret: string;

beforeAll(async () => {
  db = await createTestDb();
  ({ secret } = await createWorkspaceWithKey(db, WORKSPACE));
  const { app } = await createApp({ db, authHost: fixedAuthHost(createTestAuth(db)) });
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${portOf(server)}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeTestDb(db);
});

describe('announcedEndpoints', () => {
  it('announces the agents door under a name of its own host, naming the header it needs and not its value', () => {
    expect(announcedEndpoints('nas')).toEqual([
      { name: 'AI Router on nas', path: AGENTS_MCP_PATH, requiredHeaders: ['Authorization'] },
    ]);
    expect(mdnsInstanceName('nas')).toBe('AI Router on nas');
  });
});

describe('the agents door, as a client that found it sees it', () => {
  it('wants a key before it says what it is', async () => {
    const asking = discoverServer(`${base}${AGENTS_MCP_PATH}`);
    await expect(asking).rejects.toBeInstanceOf(DocumentFetchError);
    await expect(asking).rejects.toMatchObject({ status: HttpStatus.Unauthorized });
  });

  it('says what it is to a workspace key, through initialize, naming no workspace', async () => {
    const discovered = await discoverServer(
      `${base}${AGENTS_MCP_PATH}`,
      {},
      { headers: { authorization: `Bearer ${secret}` } },
    );
    expect(discovered).toMatchObject({
      method: DiscoveryMethod.Initialize,
      serverInfo: { name: 'ai-router-agents', version: version() },
    });
    expect(JSON.stringify(discovered)).not.toContain(WORKSPACE);
  });

  it('serves no Server Card or AI Catalog any more', async () => {
    const card = await fetch(`${base}${AGENTS_MCP_PATH}/server-card`);
    const catalog = await fetch(`${base}/.well-known/ai-catalog.json`);
    expect(card.status).toBe(HttpStatus.Unauthorized);
    expect(catalog.status).toBe(HttpStatus.NotFound);
  });
});
