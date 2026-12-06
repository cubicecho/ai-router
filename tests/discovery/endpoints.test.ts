import type { Server } from 'node:http';
import { KIND_AGENTS } from '@cubicecho/provider-discovery/mdns';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedAuthHost } from '../../server/auth/auth-host.ts';
import { HttpStatus } from '../../server/core/wire.ts';
import {
  AGENTS_API_PATH,
  AGENTS_MCP_PATH,
  mcpEndpoints,
  mdnsInstanceName,
  providerEndpoints,
} from '../../server/discovery/endpoints.ts';
import { createApp } from '../../server/http/app.ts';
import { closeTestDb, createTestAuth, createTestDb, createWorkspaceWithKey, portOf, type TestDb } from '../helpers.ts';

/** A workspace, so the door has a key it could accept. */
const WORKSPACE = 'secret-team';

/** The DNS label limit an instance name must fit, in bytes. */
const MAX_LABEL_BYTES = 63;

describe('mcpEndpoints', () => {
  it('announces the agents door under a name of its own host, naming the key header and no key', () => {
    expect(mcpEndpoints(3000, 'nas')).toEqual([
      { name: 'AI Router on nas', port: 3000, path: AGENTS_MCP_PATH, requiredHeaders: ['Authorization'] },
    ]);
  });

  it('gives each endpoint its own instance name', () => {
    const names = mcpEndpoints(3000, 'nas').map((endpoint) => endpoint.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('providerEndpoints', () => {
  it('announces /v1 as an agents provider, naming the key header and no key', () => {
    expect(providerEndpoints(3000, 'nas')).toEqual([
      {
        name: 'AI Router agents on nas',
        port: 3000,
        path: AGENTS_API_PATH,
        kind: KIND_AGENTS,
        requiredHeaders: ['Authorization'],
      },
    ]);
  });

  it('takes a name none of the MCP endpoints use', () => {
    const mcpNames = new Set(mcpEndpoints(3000, 'nas').map((endpoint) => endpoint.name));
    for (const { name } of providerEndpoints(3000, 'nas')) {
      expect(mcpNames.has(name)).toBe(false);
    }
  });
});

describe('mdnsInstanceName', () => {
  it('fits a dotted or long hostname into one DNS label', () => {
    expect(mdnsInstanceName('nas.lan')).not.toContain('.');
    const long = mdnsInstanceName('h'.repeat(100));
    expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(MAX_LABEL_BYTES);
  });
});

describe('the agents door', () => {
  let db: TestDb;
  let server: Server;
  let base: string;

  beforeAll(async () => {
    db = await createTestDb();
    await createWorkspaceWithKey(db, WORKSPACE);
    const { app } = await createApp({ db, authHost: fixedAuthHost(createTestAuth(db)) });
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${portOf(server)}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeTestDb(db);
  });

  it('stays behind its key check, so a watcher finds it wanting the header it announces', async () => {
    const response = await fetch(`${base}${AGENTS_MCP_PATH}`, { method: 'POST' });
    expect(response.status).toBe(HttpStatus.Unauthorized);
  });
});
