// The Express app: sign-in, the upstream door, the upstreams' status, health, and in production the built UI.
import { createStaticHandler, HttpStatus } from '@cubicecho/server-kit/http';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { type Auth, createAuth } from './auth.ts';
import type { Config } from './config.ts';
import {
  type AUTH_DEFAULTS,
  type AuthSettings,
  HTTP_DEFAULTS,
  type PROXY_DEFAULTS,
  type ProxySettings,
} from './defaults.ts';
import { ErrorCode, errorBody } from './errors.ts';
import type { OperationCatalogue } from './operations.ts';
import { createProxy, type UpstreamDoor } from './proxy.ts';
import { readUpstreamStatus } from './status.ts';
import { HttpMethod } from './vocabulary.ts';

/** Every path the server answers itself; the rest is the UI's. */
const SERVER_PATHS = /^\/(api|auth|healthz)(\/|$)/;

/**
 * Whether the server answers a path itself, so the UI must never put a page there.
 *
 * @param path - A URL path.
 * @returns True under `/api`, `/auth` and `/healthz`.
 */
export function isServerPath(path: string): boolean {
  return SERVER_PATHS.test(path);
}

/** How each kind of unreadable request is refused, by the `type` Express's body parser gives its error. */
const UNREADABLE_REQUESTS: Readonly<Record<string, { status: number; message: string }>> = Object.freeze({
  'entity.parse.failed': { status: HttpStatus.BadRequest, message: 'The request is not valid JSON.' },
  'entity.too.large': { status: HttpStatus.PayloadTooLarge, message: 'The request is too large.' },
  'encoding.unsupported': { status: HttpStatus.BadRequest, message: "The request's encoding is not supported." },
  'charset.unsupported': { status: HttpStatus.BadRequest, message: "The request's charset is not supported." },
});

/**
 * Reads the kind of failure Express's body parser marks its errors with.
 *
 * @param error - What a route or the body parser threw.
 * @returns Its `type`, or null when it has none.
 */
function parserErrorType(error: unknown): string | null {
  const hasType = typeof error === 'object' && error !== null && 'type' in error;
  if (!hasType) {
    return null;
  }
  return typeof error.type === 'string' ? error.type : null;
}

/**
 * Answers an error no route handled as GraphQL, in place of Express's HTML page.
 *
 * @param error - What a route or the body parser threw.
 * @param _req - Unused.
 * @param res - The response.
 * @param next - Express's own handler, for a response already under way.
 *
 * @remarks
 * An unreadable request is refused with `BAD_REQUEST`. Anything else is logged here and answered 500
 * `INTERNAL_SERVER_ERROR` with a fixed message, so nothing about an upstream reaches the browser.
 */
export function answerError(error: unknown, _req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(error);
    return;
  }
  const type = parserErrorType(error);
  const unreadable = type === null ? undefined : UNREADABLE_REQUESTS[type];
  if (unreadable !== undefined) {
    res.status(unreadable.status).json(errorBody(unreadable.message, ErrorCode.BadRequest));
    return;
  }
  console.error('[server] a request failed:', error);
  res
    .status(HttpStatus.InternalServerError)
    .json(errorBody('The server failed to answer. Try again.', ErrorCode.InternalServerError));
}

/** What the app is built from. */
export interface AppDeps {
  config: Config;
  operations: OperationCatalogue;
  /** The version, for `/healthz`. */
  version: string;
  /** Where the built UI is, in production. */
  distDir?: string;
  /** How requests to the upstreams and the provider leave; tests pass a fake. */
  fetch?: typeof fetch;
  /** The door's limits, over {@link PROXY_DEFAULTS}. */
  proxySettings?: Partial<ProxySettings>;
  /** Sign-in's lifetimes and limits, over {@link AUTH_DEFAULTS}. */
  authSettings?: Partial<AuthSettings>;
}

/** The app, and what shutdown needs from it. */
export interface App {
  app: Express;
  proxy: UpstreamDoor;
  auth: Auth;
}

/**
 * Builds the app.
 *
 * @param deps - The configuration, the operations and how requests leave.
 * @returns The app.
 */
export function createApp({
  config,
  operations,
  version,
  distDir,
  fetch: send = fetch,
  proxySettings,
  authSettings,
}: AppDeps): App {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  const auth = createAuth({ config, fetch: send, settings: authSettings });
  const proxy = createProxy({ config, operations, fetch: send, settings: proxySettings });

  // The server's own health. An upstream being down is shown in the UI, not here: the UI still serves.
  app.get('/healthz', (_req, res) => {
    res.json({ ok: true, version });
  });

  app.use(auth.router);

  app.get('/api/upstreams', auth.requirePerson, async (_req, res) => {
    res.set('cache-control', 'no-store').json(await readUpstreamStatus(config.upstreams, send));
  });

  app.post('/api/:upstream/graphql', auth.requirePerson, express.json({ limit: HTTP_DEFAULTS.bodyLimit }), (req, res) =>
    proxy.handle(req, res),
  );

  if (distDir !== undefined) {
    const serveUi = createStaticHandler(distDir);
    app.use((req, res, next) => {
      const isForServer = req.method !== HttpMethod.Get || isServerPath(req.path);
      if (isForServer) {
        next();
        return;
      }
      serveUi(req, res);
    });
  }

  app.use(answerError);

  return { app, proxy, auth };
}
