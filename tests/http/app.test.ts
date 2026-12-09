import type { Server } from 'node:http';
import { HttpStatus } from '@cubicecho/server-kit/http';
import { type App, createApp } from '../../server/app.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, type TestDb } from '../helpers.ts';

describe('the app over HTTP', () => {
  let db: TestDb;
  let app: App;
  let server: Server;
  let base: string;

  beforeAll(async () => {
    db = await createTestDb();
    app = createApp({ db, box: createTestBox(), isProduction: true });
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${portOf(server)}`;
  });
  afterAll(async () => {
    await app.closeDoors();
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
      body: JSON.stringify({ query: '{ workspaces { slug } }' }),
    });
    expect(await response.json()).toEqual({ data: { workspaces: [] } });
  });

  it('mounts /v1, which lists no models while there are no providers', async () => {
    const response = await fetch(`${base}/v1/models`);
    expect(await response.json()).toEqual({ object: 'list', data: [] });
  });

  it('mounts a workspace’s /mcp/w/<workspace>, which answers 404 for a workspace that does not exist', async () => {
    const response = await fetch(`${base}/mcp/w/nowhere`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(response.status).toBe(HttpStatus.NotFound);
  });

  it('mounts the /runs doors, which answer 404 for a run that does not exist', async () => {
    const response = await fetch(`${base}/runs/abc/terminal`);
    expect(response.status).toBe(HttpStatus.NotFound);
  });
});
