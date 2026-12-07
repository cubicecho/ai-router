import { HttpStatus } from '@cubicecho/server-kit/http';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../server/app.ts';
import { CALLBACK_PATH, LOCAL_PERSON, SESSION_COOKIE } from '../../server/auth.ts';
import type { AuthSettings } from '../../server/defaults.ts';
import { readOperationCatalogue } from '../../server/operations.ts';
import { ExtraHttpStatus } from '../../server/vocabulary.ts';
import {
  bodyOf,
  jsonResponse,
  operationDir,
  removeOperationDirs,
  type Served,
  serve,
  TEST_SECRET,
  testConfig,
} from './helpers.ts';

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
  await removeOperationDirs();
  vi.restoreAllMocks();
});

/** The provider's endpoints, as the fake names them. */
const Endpoint = { Discovery: 'discovery', Token: 'token', Keys: 'keys' } as const;
type Endpoint = (typeof Endpoint)[keyof typeof Endpoint];

/** Each endpoint of the fake provider, by its URL. */
const ENDPOINTS_BY_URL: Readonly<Record<string, Endpoint>> = Object.freeze({
  [`${ISSUER}/.well-known/openid-configuration`]: Endpoint.Discovery,
  [`${ISSUER}/token`]: Endpoint.Token,
  [`${ISSUER}/jwks`]: Endpoint.Keys,
});
/** A time limit on the provider short enough for a test to wait out. */
const SHORT_PROVIDER_TIMEOUT_MS = 50;

/** How a test's fake provider differs from a working one. */
interface FakeProvider {
  /** Fields over the discovery document; one set to undefined is left out. */
  discovery?: Record<string, unknown>;
  /** An endpoint that never answers, failing only when its request is abandoned. */
  hangs?: Endpoint;
  /** Sign-in's limits, where the test sets them. */
  settings?: Partial<AuthSettings>;
}

/**
 * A request that never answers, and fails once its signal aborts.
 *
 * @param [signal] - The request's signal.
 * @returns A promise that only rejects.
 */
function hang(signal?: AbortSignal | null): Promise<Response> {
  return new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason));
  });
}

/**
 * Serves the app beside a fake OIDC provider, which signs whatever ID token claims it is told to.
 *
 * @param claims - Claims beside the ones a valid token needs; `nonce: undefined` keeps the sign-in's.
 * @param provider - How the provider misbehaves, where the test makes it.
 * @returns The app's origin, and the forms the token endpoint received.
 */
async function startWithProvider(claims: Record<string, unknown> = {}, provider: FakeProvider = {}) {
  const tokenForms: URLSearchParams[] = [];
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
  let nonce = '';
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const endpoint = ENDPOINTS_BY_URL[url];
    if (endpoint !== undefined && endpoint === provider.hangs) {
      return hang(init?.signal);
    }
    if (endpoint === Endpoint.Discovery) {
      return jsonResponse({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/authorize`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/jwks`,
        ...provider.discovery,
      });
    }
    if (endpoint === Endpoint.Keys) {
      return jsonResponse({ keys: [jwk] });
    }
    if (endpoint === Endpoint.Token) {
      tokenForms.push(new URLSearchParams(String(init?.body)));
      const idToken = await new SignJWT({ sub: 'u1', name: 'Ada', email: 'ada@example.test', nonce, ...claims })
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(ISSUER)
        .setAudience(CLIENT_ID)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);
      return jsonResponse({ id_token: idToken });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  const operations = await readOperationCatalogue(await operationDir({}));
  const { app } = createApp({
    config: testConfig(PROVIDER_ENV),
    operations,
    version: 't',
    fetch,
    authSettings: provider.settings,
  });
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
  expect(login.status).toBe(HttpStatus.Found);
  const authorize = new URL(login.headers.get('location') ?? '');
  expect(authorize.origin + authorize.pathname).toBe(`${ISSUER}/authorize`);
  expect(authorize.searchParams.get('redirect_uri')).toBe(`${APP_URL}${CALLBACK_PATH}`);
  expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
  rememberNonce(authorize.searchParams.get('nonce') ?? '');
  const callback = new URL(`${url}${CALLBACK_PATH}`);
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

    expect(callback.status).toBe(HttpStatus.Found);
    expect(callback.headers.get('location')).toBe('/llm-router/pools');
    const cookie = cookiesOf(callback);
    expect(cookie).toContain(`${SESSION_COOKIE}=`);
    const after = await bodyOf(await fetch(`${url}/auth/session`, { headers: { cookie } }));
    expect(after.person).toEqual({ id: 'u1', name: 'Ada', email: 'ada@example.test' });
    expect((await fetch(`${url}/api/upstreams`, { headers: { cookie } })).status).toBe(HttpStatus.Ok);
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
    expect(cookiesOf(callback)).not.toContain(`${SESSION_COOKIE}=e`);
    expect(tokenForms).toHaveLength(0);
  });

  it("refuses an ID token for another sign-in's nonce", async () => {
    const { url, rememberNonce, tokenForms } = await startWithProvider({ nonce: 'someone-else' });

    const callback = await signIn(url, rememberNonce);

    // The token was fetched, so only the nonce can have refused it: the first test signs in with the same fake.
    expect(tokenForms).toHaveLength(1);
    expect(callback.headers.get('location')).toMatch(/^\/login\?error=/);
    expect(cookiesOf(callback)).not.toContain(`${SESSION_COOKIE}=e`);
  });

  it('refuses a session cookie it did not sign', async () => {
    const { url } = await startWithProvider();
    const forged = await new SignJWT({ sub: 'mallory' })
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode('x'.repeat(64)));
    const response = await fetch(`${url}/api/upstreams`, { headers: { cookie: `${SESSION_COOKIE}=${forged}` } });
    expect(response.status).toBe(ExtraHttpStatus.Unauthorized);
  });

  it.each(['//evil.test/x', '/\\evil.test/x', '/%5Cevil.test/x', '/%09/evil.test/x'])(
    'sends a sign-in asked to go to %s home after the provider',
    async (next) => {
      const { url, rememberNonce } = await startWithProvider();

      const callback = await signIn(url, rememberNonce, { next });

      expect(callback.headers.get('location')).toBe('/');
    },
  );

  it('gives up on a provider whose discovery document never comes', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { url } = await startWithProvider(
      {},
      { hangs: Endpoint.Discovery, settings: { providerTimeoutMs: SHORT_PROVIDER_TIMEOUT_MS } },
    );

    const login = await fetch(`${url}/auth/login`, { redirect: 'manual' });

    expect(login.headers.get('location')).toMatch(/^\/login\?error=/);
  });

  it.each([Endpoint.Token, Endpoint.Keys])('gives up on a provider whose %s endpoint never answers', async (hangs) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { url, rememberNonce } = await startWithProvider(
      {},
      { hangs, settings: { providerTimeoutMs: SHORT_PROVIDER_TIMEOUT_MS } },
    );

    const callback = await signIn(url, rememberNonce);

    expect(callback.headers.get('location')).toMatch(/^\/login\?error=/);
  });

  it('refuses a discovery document that lacks an endpoint, before sending anyone to the provider', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { url } = await startWithProvider({}, { discovery: { jwks_uri: undefined } });

    const login = await fetch(`${url}/auth/login`, { redirect: 'manual' });

    expect(login.headers.get('location')).toMatch(/^\/login\?error=/);
  });

  it.each([`${SESSION_COOKIE}=%E0%A4%A`, `${SESSION_COOKIE}=%`])(
    'treats a malformed cookie %s as no session',
    async (cookie) => {
      const { url } = await startWithProvider();

      const response = await fetch(`${url}/auth/session`, { headers: { cookie } });

      expect(response.status).toBe(HttpStatus.Ok);
      expect((await bodyOf(response)).person).toBeNull();
    },
  );

  it('signs a person out by clearing the session cookie', async () => {
    const { url, rememberNonce } = await startWithProvider();
    const cookie = cookiesOf(await signIn(url, rememberNonce));

    const logout = await fetch(`${url}/auth/logout`, { method: 'POST', headers: { cookie } });

    expect(logout.status).toBe(ExtraHttpStatus.NoContent);
    expect(logout.headers.getSetCookie()).toEqual([
      expect.stringMatching(new RegExp(`^${SESSION_COOKIE}=;.*Expires=Thu, 01 Jan 1970`)),
    ]);
  });

  it('signs everyone in as the local network under SECURE_LOCAL_NET', async () => {
    const operations = await readOperationCatalogue(await operationDir({}));
    const { app } = createApp({ config: testConfig(), operations, version: 't' });
    served = await serve(app);
    const session = await (await fetch(`${served.url}/auth/session`)).json();
    expect(session).toEqual({ person: LOCAL_PERSON, providerName: null });
  });
});
