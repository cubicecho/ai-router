import type { Server } from 'node:http';
import { getIntrospectionQuery } from 'graphql';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fixedAuthHost } from '../../server/auth/auth-host.ts';
import { createApp } from '../../server/http/app.ts';
import { ChildMode } from '../../server/tools/child-users.ts';
import {
  closeTestDb,
  createSessionToken,
  createTestAuth,
  createTestDb,
  createUser,
  createWorkerWithKey,
  createWorkspaceWithKey,
  portOf,
  type TestDb,
} from '../helpers.ts';

const SCHEMA = getIntrospectionQuery();
const ONE_TYPE = '{ __type(name: "Query") { name } }';
/** How graphql-js words its refusal. */
const REFUSED = 'GraphQL introspection has been disabled';

let db: TestDb;
let server: Server;
let base: string;
let session: string;
let userKey: string;
let workspaceKey: string;
let workerKey: string;

/** A GraphQL response body, shaped by the caller. */
// biome-ignore lint/suspicious/noExplicitAny: each test reads the fields its own query asked for
type AnyBody = any;

/**
 * Posts an operation to /graphql.
 *
 * @param query - The operation.
 * @param [headers] - The credential.
 * @returns The JSON body.
 */
async function ask(query: string, headers: Record<string, string> = {}): Promise<AnyBody> {
  const response = await fetch(`${base}/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ query }),
  });
  return response.json();
}

/**
 * Writes a credential as a bearer.
 *
 * @param secret - The session token or key.
 * @returns The header.
 */
const bearer = (secret: string): Record<string, string> => ({ authorization: `Bearer ${secret}` });

/**
 * Expects a body to be introspection's refusal.
 *
 * @param body - The response body.
 */
function expectRefused(body: AnyBody): void {
  expect(body.data).toBeUndefined();
  expect(body.errors[0].message).toContain(REFUSED);
}

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'production');
  db = await createTestDb();
  const auth = createTestAuth(db);
  const ada = await createUser(db, 'ada@example.com');
  session = await createSessionToken(auth, ada.userId);
  workspaceKey = (await createWorkspaceWithKey(db, 'min-agent')).secret;
  workerKey = (await createWorkerWithKey(db, 'gpu-box')).secret;
  const children = { mode: ChildMode.Isolated, reason: '' };
  const { app } = await createApp({ db, authHost: fixedAuthHost(auth), children, trustProxy: false });
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${portOf(server)}`;
  const made = await ask('mutation { createUserKey(name: "codegen") { secret } }', bearer(session));
  userKey = made.data.createUserKey.secret;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeTestDb(db);
  vi.unstubAllEnvs();
});

describe('introspection in production', () => {
  it('answers the whole schema to a session and to a user key', async () => {
    const credentials = [bearer(session), bearer(userKey), { 'x-api-key': userKey }];
    for (const headers of credentials) {
      const body = await ask(SCHEMA, headers);
      expect(body.errors).toBeUndefined();
      expect(body.data.__schema.queryType.name).toBe('Query');
    }
  });

  it('refuses nobody, a workspace key, a worker key and a key that does not hold', async () => {
    const credentials = [{}, bearer(workspaceKey), bearer(workerKey), bearer('aiu_made_up')];
    for (const headers of credentials) {
      expectRefused(await ask(SCHEMA, headers));
      expectRefused(await ask(ONE_TYPE, headers));
    }
  });

  it('refuses nobody what a person was just answered, and answers the person again', async () => {
    expect((await ask(ONE_TYPE, bearer(session))).data.__type.name).toBe('Query');
    expectRefused(await ask(ONE_TYPE));
    expect((await ask(ONE_TYPE, bearer(session))).data.__type.name).toBe('Query');
  });

  it('refuses two different keys', async () => {
    expectRefused(await ask(ONE_TYPE, { ...bearer(session), 'x-api-key': userKey }));
  });

  it('refuses a fragment that introspects', async () => {
    expectRefused(await ask('query { ...Peek } fragment Peek on Query { hidden: __schema { queryType { name } } }'));
  });

  it('gives nobody a hint that names a field', async () => {
    const body = await ask('{ workspacez { id } }');
    expect(body.errors[0].message).toBe('Cannot query field "workspacez" on type "Query".');
  });

  it('leaves __typename to everyone', async () => {
    expect((await ask('{ __typename }')).data.__typename).toBe('Query');
  });
});
