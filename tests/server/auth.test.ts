import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.ts';
import { readOperationCatalogue } from '../../server/operations.ts';
import { bodyOf, operationDir, type Served, serve, TEST_SECRET, testConfig } from './helpers.ts';

const ISSUER = 'https://id.test';
const CLIENT_ID = 'ai-router';
const APP_URL = 'http://ui.test';
const PROVIDER_ENV = {
  SECURE_LOCAL_NET: '',
  OIDC_ISSUER: ISSUER,
  OIDC_CLIENT_ID: CLIENT_ID,
  OIDC_CLIENT_SECRET: 'shh',
  OIDC_NAME: 'heautou',
  SESSION_SECRET: TEST_SECRET,
  APP_URL,
};

let served: Served | null = null;
afterEach(async () => {
  await served?.close();
  served = null;
});

/**
 * Serves the app beside a fake OIDC provider, which signs whatever ID token claims it is told to.
 *
 * @param claims - Claims beside the ones a valid token needs; `nonce: undefined` keeps the sign-in's.
 * @returns The app's origin, and the forms the token endpoint received.
 */
async function startWithProvider(claims: Record<string, unknown> = {}) {
  const tokenForms: URLSearchParams[] = [];
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
  let nonce = '';
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
      return json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/authorize`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/jwks`,
      });
    }
    if (url === `${ISSUER}/jwks`) {
      return json({ keys: [jwk] });
    }
    if (url === `${ISSUER}/token`) {
      tokenForms.push(new URLSearchParams(String(init?.body)));
      const idToken = await new SignJWT({ sub: 'u1', name: 'Ada', email: 'ada@example.test', nonce, ...claims })
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(ISSUER)
        .setAudience(CLIENT_ID)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);
      return json({ id_token: idToken });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  const operations = await readOperationCatalogue(await operationDir({}));
  const { app } = createApp({ config: testConfig(PROVIDER_ENV), operations, version: 't', fetch });
  served = await serve(app);
  return {
    url: served.url,
    tokenForms,
    /** Remembers the nonce the sign-in sent, as the provider would. */
    rememberNonce: (value: string) => {
      nonce = value;
    },
  };
}

/**
 * The cookies a response sets, as a `cookie` header.
 *
 * @param response - The response.
 * @returns Each cookie's name and value.
 */
function cookiesOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
}

/** How a test's sign-in differs from an ordinary one. */
interface SignInOptions {
  /** The state to come back with; the sign-in's own when left out. */
  state?: string;
  /** Where to go afterwards, sent encoded as the UI sends it. */
  next?: string;
}

/**
 * Runs a sign-in up to the provider's redirect back.
 *
 * @param url - The app's origin.
 * @param rememberNonce - Tells the fake provider the nonce.
 * @param options - The state and the `next` path, where the test sets them.
 * @returns The callback's response.
 */
async function signIn(
  url: string,
  rememberNonce: (nonce: string) => void,
  { state, next = '/llm-router/pools' }: SignInOptions = {},
) {
  const login = await fetch(`${url}/auth/login?${new URLSearchParams({ next })}`, { redirect: 'manual' });
  expect(login.status).toBe(302);
  const authorize = new URL(login.headers.get('location') ?? '');
  expect(authorize.origin + authorize.pathname).toBe(`${ISSUER}/authorize`);
  expect(authorize.searchParams.get('redirect_uri')).toBe(`${APP_URL}/auth/callback`);
  expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
  rememberNonce(authorize.searchParams.get('nonce') ?? '');
  const callback = new URL(`${url}/auth/callback`);
  callback.search = new URLSearchParams({
    code: 'the-code',
    state: state ?? authorize.searchParams.get('state') ?? '',
  }).toString();
  return fetch(callback, { redirect: 'manual', headers: { cookie: cookiesOf(login) } });
}

describe('sign-in', () => {
  it('signs a person in through the provider, and their session reaches /api', async () => {
    const { url, rememberNonce } = await startWithProvider();
    const before = await (await fetch(`${url}/auth/session`)).json();
    expect(before).toEqual({ person: null, providerName: 'heautou' });

    const callback = await signIn(url, rememberNonce);

    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe('/llm-router/pools');
    const cookie = cookiesOf(callback);
    expect(cookie).toContain('ai_router_session=');
    const after = await bodyOf(await fetch(`${url}/auth/session`, { headers: { cookie } }));
    expect(after.person).toEqual({ id: 'u1', name: 'Ada', email: 'ada@example.test' });
    expect((await fetch(`${url}/api/upstreams`, { headers: { cookie } })).status).toBe(200);
  });

  it("trades the provider's code with the sign-in's PKCE verifier", async () => {
    const { url, rememberNonce, tokenForms } = await startWithProvider();

    await signIn(url, rememberNonce);

    expect(tokenForms).toHaveLength(1);
    expect(tokenForms[0]?.get('code')).toBe('the-code');
    expect(tokenForms[0]?.get('code_verifier')).toMatch(/^[\w-]{43}$/);
  });

  it('refuses a callback whose state is not the sign-in it started, before asking the provider', async () => {
    const { url, rememberNonce, tokenForms } = await startWithProvider();

    const callback = await signIn(url, rememberNonce, { state: 'forged' });

    expect(callback.headers.get('location')).toMatch(/^\/login\?error=/);
    expect(cookiesOf(callback)).not.toContain('ai_router_session=e');
    expect(tokenForms).toHaveLength(0);
  });

  it("refuses an ID token for another sign-in's nonce", async () => {
    const { url, rememberNonce, tokenForms } = await startWithProvider({ nonce: 'someone-else' });

    const callback = await signIn(url, rememberNonce);

    // The token was fetched, so only the nonce can have refused it: the first test signs in with the same fake.
    expect(tokenForms).toHaveLength(1);
    expect(callback.headers.get('location')).toMatch(/^\/login\?error=/);
    expect(cookiesOf(callback)).not.toContain('ai_router_session=e');
  });

  it('refuses a session cookie it did not sign', async () => {
    const { url } = await startWithProvider();
    const forged = await new SignJWT({ sub: 'mallory' })
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode('x'.repeat(64)));
    const response = await fetch(`${url}/api/upstreams`, { headers: { cookie: `ai_router_session=${forged}` } });
    expect(response.status).toBe(401);
  });

  it.each(['//evil.test/x', '/\\evil.test/x', '/%5Cevil.test/x', '/%09/evil.test/x'])(
    'sends a sign-in asked to go to %s home after the provider',
    async (next) => {
      const { url, rememberNonce } = await startWithProvider();

      const callback = await signIn(url, rememberNonce, { next });

      expect(callback.headers.get('location')).toBe('/');
    },
  );

  it.each(['ai_router_session=%E0%A4%A', 'ai_router_session=%'])(
    'treats a malformed cookie %s as no session',
    async (cookie) => {
      const { url } = await startWithProvider();

      const response = await fetch(`${url}/auth/session`, { headers: { cookie } });

      expect(response.status).toBe(200);
      expect((await bodyOf(response)).person).toBeNull();
    },
  );

  it('signs a person out by clearing the session cookie', async () => {
    const { url, rememberNonce } = await startWithProvider();
    const cookie = cookiesOf(await signIn(url, rememberNonce));

    const logout = await fetch(`${url}/auth/logout`, { method: 'POST', headers: { cookie } });

    expect(logout.status).toBe(204);
    expect(logout.headers.getSetCookie()).toEqual([
      expect.stringMatching(/^ai_router_session=;.*Expires=Thu, 01 Jan 1970/),
    ]);
  });

  it('signs everyone in as the local network under SECURE_LOCAL_NET', async () => {
    const operations = await readOperationCatalogue(await operationDir({}));
    const { app } = createApp({ config: testConfig(), operations, version: 't' });
    served = await serve(app);
    const session = await (await fetch(`${served.url}/auth/session`)).json();
    expect(session).toEqual({ person: { id: 'local', name: 'Local network', email: null }, providerName: null });
  });
});
