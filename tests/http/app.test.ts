import type { Server } from 'node:http';
import { HttpStatus } from '@cubicecho/server-kit/http';
import { createApp } from '../../server/app.ts';
import { HTTP_NOT_IMPLEMENTED } from '../../server/consts.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, type TestDb } from '../helpers.ts';

describe('the app over HTTP', () => {
  let db: TestDb;
  let server: Server;
  let base: string;

  beforeAll(async () => {
    db = await createTestDb();
    server = createApp({ db, box: createTestBox(), isProduction: true }).listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${portOf(server)}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await closeTestDb(db);
  });

  it('answers health while the database answers', async () => {
    const response = await fetch(`${base}/healthz`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
  });

  it('answers GraphQL on /graphql', async () => {
    const response = await fetch(`${base}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '{ spaces { slug } }' }),
    });
    expect(await response.json()).toEqual({ data: { spaces: [] } });
  });

  it('mounts a space’s /mcp, which answers 404 for a space that does not exist', async () => {
    const response = await fetch(`${base}/s/nowhere/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(response.status).toBe(HttpStatus.NotFound);
  });

  it.each(['/s/default/v1/chat/completions', '/workers/hello', '/runs/abc/events'])(
    'answers 501 on %s until its step',
    async (path) => {
      const response = await fetch(`${base}${path}`, { method: 'POST' });
      expect(response.status).toBe(HTTP_NOT_IMPLEMENTED);
    },
  );
});
