// Who may use the UI. The server holds every upstream's credential, so nothing reaches `/api` without a person:
// one signed in through the OIDC provider, or anyone at all under SECURE_LOCAL_NET. There is no database: a session
// is a signed cookie, and sign-in is OIDC's authorization code flow with PKCE, its state in a short-lived cookie.
// Whoever the provider lets sign in may use the UI; its groups decide, not a list here.
import { randomBytes } from 'node:crypto';
import { HttpStatus } from '@cubicecho/server-kit/http';
import type { CookieOptions, NextFunction, Request, Response, Router } from 'express';
import express from 'express';
import { createRemoteJWKSet, customFetch, jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import type { Config, OidcConfig } from './config.ts';
import { MS_PER_SECOND, SECONDS_PER_DAY, SECONDS_PER_MINUTE } from './consts.ts';
import { AUTH_DEFAULTS, type AuthSettings } from './defaults.ts';
import { ErrorCode, errorBody } from './errors.ts';
import { ExtraHttpStatus, HttpMethod, MediaType, UrlProtocol } from './vocabulary.ts';

/** The cookie holding a session. */
export const SESSION_COOKIE = 'ai_router_session';
/** The cookie holding a sign-in in progress. */
const SIGN_IN_COOKIE = 'ai_router_sign_in';
/** Where the provider sends people back to. */
export const CALLBACK_PATH = '/auth/callback';
/** Where sign-in sends people when it fails, with the reason after it. */
const LOGIN_ERROR_PATH = '/login?error=';
/** Where people go when there is nowhere else to send them. */
const HOME_PATH = '/';
/** The path every cookie here is set and cleared on. */
const COOKIE_PATH = '/';
/** How cookies here travel on requests from other sites: on top-level navigation only. */
const COOKIE_SAME_SITE = 'lax' as const;
/** The algorithm sessions and sign-ins in progress are signed with. */
const SIGNING_ALGORITHM = 'HS256';
/** What sign-in asks the provider for: an authorization code. */
const OAUTH_RESPONSE_TYPE = 'code';
/** How the code is traded for tokens. */
const OAUTH_GRANT_TYPE = 'authorization_code';
/** The claims sign-in asks the provider for. */
const OIDC_SCOPE = 'openid profile email';
/** How a PKCE challenge is made from its verifier: SHA-256, base64url. */
const PKCE_CHALLENGE_METHOD = 'S256';
/** The digest {@link PKCE_CHALLENGE_METHOD} names, as Web Crypto spells it. */
const PKCE_DIGEST = 'SHA-256';

/** A signed-in person, as the UI shows them. */
export interface Person {
  /** The provider's subject. */
  id: string;
  name: string;
  email: string | null;
}

/** The person under SECURE_LOCAL_NET. */
export const LOCAL_PERSON: Readonly<Person> = Object.freeze({ id: 'local', name: 'Local network', email: null });

/** What `GET /auth/session` answers. */
export interface SessionAnswer {
  person: Person | null;
  /** How people sign in here: the provider's name, or null under SECURE_LOCAL_NET alone. */
  providerName: string | null;
}

/** The parts of a provider's discovery document sign-in uses. */
const ProviderEndpoints = z.object({
  issuer: z.string(),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  jwks_uri: z.url(),
});

/** A provider's endpoints, as its discovery document gives them. */
type ProviderEndpoints = z.infer<typeof ProviderEndpoints>;

/** The part of a token endpoint's reply sign-in uses. */
const TokenReply = z.object({ id_token: z.string() });

/** What sign-in is built from. */
export interface AuthDeps {
  config: Pick<Config, 'appUrl' | 'oidc' | 'secureLocalNet' | 'sessionSecret'>;
  /** How the provider is reached; tests pass a fake. */
  fetch?: typeof fetch;
  /** The clock, in ms; tests pass their own. */
  now?: () => number;
  settings?: Partial<AuthSettings>;
}

/** Sign-in's routes, and the guard on everything else. */
export interface Auth {
  /** `/auth/login`, `/auth/callback`, `/auth/logout` and `/auth/session`. */
  router: Router;
  /** Refuses a request with no person, as GraphQL, with {@link ErrorCode.Unauthenticated}. */
  requirePerson: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  /** The request's person, or null. */
  findPerson: (req: Request) => Promise<Person | null>;
}

/**
 * Decodes percent escapes once.
 *
 * @param text - Text that may hold escapes.
 * @returns The decoded text, or null when an escape is malformed.
 */
function decodeOnce(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/**
 * Finds one cookie.
 *
 * @param req - The request.
 * @param name - The cookie.
 * @returns Its value, or null, also when its escapes are malformed.
 */
function findCookie(req: Request, name: string): string | null {
  for (const pair of (req.headers.cookie ?? '').split(';')) {
    const [key, ...rest] = pair.trim().split('=');
    if (key === name) {
      return decodeOnce(rest.join('='));
    }
  }
  return null;
}

/**
 * A random URL-safe string.
 *
 * @param bytes - How many random bytes it holds.
 * @returns The bytes, base64url.
 */
function randomToken(bytes: number): string {
  return randomBytes(bytes).toString('base64url');
}

/**
 * The S256 challenge for a PKCE verifier.
 *
 * @param verifier - The verifier.
 * @returns Its SHA-256, base64url.
 */
async function challengeOf(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(PKCE_DIGEST, new TextEncoder().encode(verifier));
  return Buffer.from(digest).toString('base64url');
}

/**
 * Where sign-in sends someone it failed for.
 *
 * @param message - What failed, for the sign-in page to show.
 * @returns The login page's path, with the message.
 */
function loginErrorPath(message: string): string {
  return `${LOGIN_ERROR_PATH}${encodeURIComponent(message)}`;
}

/** An origin no path can name, to resolve a path against. */
const PLACEHOLDER_ORIGIN = 'http://next.invalid';

/**
 * Whether a path, resolved as a browser would, stays on the page's origin.
 *
 * @param path - A path, possibly crafted.
 * @returns True for a path starting `/` that resolves to the same origin.
 */
function staysOnOrigin(path: string): boolean {
  return path.startsWith('/') && URL.parse(path, PLACEHOLDER_ORIGIN)?.origin === PLACEHOLDER_ORIGIN;
}

/**
 * Keeps a path on this origin, so a crafted link can't send a fresh session elsewhere.
 *
 * @param next - Where the UI asked to go after sign-in.
 * @returns The path, or `/`.
 *
 * @remarks
 * The path is resolved by URL rules, so `//host`, `/\host` and `/<tab>/host` are refused, and it is checked again
 * decoded once, for whatever decodes it on the way. The UI keeps the same rule in `web/lib/next-path.ts`.
 */
export function safeNext(next: unknown): string {
  if (typeof next !== 'string') {
    return HOME_PATH;
  }
  const decoded = decodeOnce(next);
  const isSafe = decoded !== null && staysOnOrigin(next) && staysOnOrigin(decoded);
  return isSafe ? next : HOME_PATH;
}

/**
 * Builds sign-in.
 *
 * @param deps - The configuration, and how the provider is reached.
 * @returns The routes and the guard.
 */
export function createAuth({ config, fetch: send = fetch, now = Date.now, settings }: AuthDeps): Auth {
  const { sessionDays, signInMinutes, providerTimeoutMs, tokenBytes } = { ...AUTH_DEFAULTS, ...settings };
  const sessionSeconds = sessionDays * SECONDS_PER_DAY;
  const signInSeconds = signInMinutes * SECONDS_PER_MINUTE;
  const key = new TextEncoder().encode(config.sessionSecret);
  const isSecure = config.appUrl.protocol === UrlProtocol.Https;
  const redirectUri = new URL(CALLBACK_PATH, config.appUrl).href;
  let endpoints: Promise<ProviderEndpoints> | null = null;
  let keys: ReturnType<typeof createRemoteJWKSet> | null = null;

  /**
   * Reads the provider's discovery document once, and again after a failure.
   *
   * @param oidc - The provider.
   * @returns Its endpoints.
   */
  function providerEndpoints(oidc: OidcConfig): Promise<ProviderEndpoints> {
    endpoints ??= (async () => {
      const url = `${oidc.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`;
      const response = await send(url, { signal: AbortSignal.timeout(providerTimeoutMs) });
      if (!response.ok) {
        throw new Error(`${url} answered HTTP ${response.status}`);
      }
      return ProviderEndpoints.parse(await response.json());
    })();
    endpoints.catch(() => {
      endpoints = null;
    });
    return endpoints;
  }

  /**
   * The options every cookie here is set with.
   *
   * @param maxAgeSeconds - How long the cookie lasts, in seconds.
   * @returns Express's cookie options.
   */
  function cookieOptions(maxAgeSeconds: number): CookieOptions {
    return {
      httpOnly: true,
      sameSite: COOKIE_SAME_SITE,
      secure: isSecure,
      path: COOKIE_PATH,
      maxAge: maxAgeSeconds * MS_PER_SECOND,
    };
  }

  /**
   * Signs claims with the session secret.
   *
   * @param claims - What the token holds.
   * @param seconds - How long it is good for, in seconds.
   * @returns The signed token.
   */
  async function sign(claims: Record<string, unknown>, seconds: number): Promise<string> {
    const issuedAt = Math.floor(now() / MS_PER_SECOND);
    return new SignJWT(claims)
      .setProtectedHeader({ alg: SIGNING_ALGORITHM })
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + seconds)
      .sign(key);
  }

  /**
   * Checks a token this server signed.
   *
   * @param token - The token, or null for none.
   * @returns Its claims, or null when there is none, or it is forged, malformed or expired.
   */
  async function verify(token: string | null): Promise<Record<string, unknown> | null> {
    if (token === null) {
      return null;
    }
    try {
      const { payload } = await jwtVerify(token, key, {
        algorithms: [SIGNING_ALGORITHM],
        currentDate: new Date(now()),
      });
      return payload;
    } catch {
      return null;
    }
  }

  /**
   * Finds who is making a request.
   *
   * @param req - The request.
   * @returns The session's person, the local network's under SECURE_LOCAL_NET, or null.
   */
  async function findPerson(req: Request): Promise<Person | null> {
    const claims = await verify(findCookie(req, SESSION_COOKIE));
    const sub = claims?.sub;
    const hasSession = claims !== null && typeof sub === 'string';
    if (hasSession) {
      return {
        id: sub,
        name: typeof claims.name === 'string' ? claims.name : sub,
        email: typeof claims.email === 'string' ? claims.email : null,
      };
    }
    return config.secureLocalNet ? LOCAL_PERSON : null;
  }

  const router = express.Router();

  router.get('/auth/session', async (req, res) => {
    const answer: SessionAnswer = { person: await findPerson(req), providerName: config.oidc?.name ?? null };
    res.set('cache-control', 'no-store').json(answer);
  });

  router.get('/auth/login', async (req, res) => {
    const oidc = config.oidc;
    if (oidc === null) {
      res.redirect(HttpStatus.Found, HOME_PATH);
      return;
    }
    try {
      const provider = await providerEndpoints(oidc);
      const state = randomToken(tokenBytes);
      const verifier = randomToken(tokenBytes);
      const nonce = randomToken(tokenBytes);
      const pending = await sign({ state, verifier, nonce, next: safeNext(req.query.next) }, signInSeconds);
      res.cookie(SIGN_IN_COOKIE, pending, cookieOptions(signInSeconds));
      const url = new URL(provider.authorization_endpoint);
      url.search = new URLSearchParams({
        response_type: OAUTH_RESPONSE_TYPE,
        client_id: oidc.clientId,
        redirect_uri: redirectUri,
        scope: OIDC_SCOPE,
        state,
        nonce,
        code_challenge: await challengeOf(verifier),
        code_challenge_method: PKCE_CHALLENGE_METHOD,
      }).toString();
      res.redirect(HttpStatus.Found, url.href);
    } catch (error) {
      console.error('[auth] the provider could not be read:', error);
      res.redirect(HttpStatus.Found, loginErrorPath('The sign-in provider could not be reached.'));
    }
  });

  router.get(CALLBACK_PATH, async (req, res) => {
    const oidc = config.oidc;
    const pending = await verify(findCookie(req, SIGN_IN_COOKIE));
    res.clearCookie(SIGN_IN_COOKIE, { path: COOKIE_PATH });
    const fail = (message: string) => res.redirect(HttpStatus.Found, loginErrorPath(message));
    const { code, state } = req.query;
    const isUnexpected = oidc === null || pending === null || typeof code !== 'string' || state !== pending.state;
    if (isUnexpected) {
      fail('That sign-in expired or did not start here. Try again.');
      return;
    }
    try {
      const provider = await providerEndpoints(oidc);
      const tokenResponse = await send(provider.token_endpoint, {
        method: HttpMethod.Post,
        headers: {
          'content-type': MediaType.FormUrlEncoded,
          authorization: `Basic ${Buffer.from(`${encodeURIComponent(oidc.clientId)}:${encodeURIComponent(oidc.clientSecret)}`).toString('base64')}`,
        },
        body: new URLSearchParams({
          grant_type: OAUTH_GRANT_TYPE,
          code,
          redirect_uri: redirectUri,
          code_verifier: String(pending.verifier),
        }),
        signal: AbortSignal.timeout(providerTimeoutMs),
      });
      if (!tokenResponse.ok) {
        throw new Error(`the token endpoint answered HTTP ${tokenResponse.status}`);
      }
      const { id_token: idToken } = TokenReply.parse(await tokenResponse.json());
      keys ??= createRemoteJWKSet(new URL(provider.jwks_uri), {
        [customFetch]: send,
        timeoutDuration: providerTimeoutMs,
      });
      const { payload } = await jwtVerify(idToken, keys, {
        issuer: provider.issuer,
        audience: oidc.clientId,
        currentDate: new Date(now()),
      });
      const { nonce, sub, email } = payload;
      const isOtherSignIn = nonce !== pending.nonce || typeof sub !== 'string';
      if (isOtherSignIn) {
        throw new Error('the ID token does not match this sign-in');
      }
      const name = [payload.name, payload.preferred_username, email, sub].find((value) => typeof value === 'string');
      const session = await sign({ sub, name, email: typeof email === 'string' ? email : null }, sessionSeconds);
      res.cookie(SESSION_COOKIE, session, cookieOptions(sessionSeconds));
      res.redirect(HttpStatus.Found, safeNext(pending.next));
    } catch (error) {
      console.error('[auth] sign-in failed:', error);
      fail('Sign-in failed at the provider. Try again.');
    }
  });

  router.post('/auth/logout', (_req, res) => {
    res.clearCookie(SESSION_COOKIE, { path: COOKIE_PATH });
    res.status(ExtraHttpStatus.NoContent).end();
  });

  /**
   * Lets a request with a person through, and refuses the rest with {@link ErrorCode.Unauthenticated}.
   *
   * @param req - The request.
   * @param res - Its response.
   * @param next - The next handler.
   */
  async function requirePerson(req: Request, res: Response, next: NextFunction): Promise<void> {
    const person = await findPerson(req);
    if (person === null) {
      res.status(ExtraHttpStatus.Unauthorized).json(errorBody('Sign in first.', ErrorCode.Unauthenticated));
      return;
    }
    next();
  }

  return { router, requirePerson, findPerson };
}
