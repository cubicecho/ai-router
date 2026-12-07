// The Express app: sign-in, the upstream door, the upstreams' status, health, and in production the built UI.
import { createStaticHandler } from '@cubicecho/server-kit/http';
import express, { type Express } from 'express';
import { type Auth, createAuth } from './auth.ts';
import type { Config } from './config.ts';
import type { OperationCatalogue } from './operations.ts';
import { createProxy, type PROXY_DEFAULTS, type ProxySettings, type UpstreamDoor } from './proxy.ts';
import { readUpstreamStatus } from './status.ts';

/** The largest body the door takes: variables only, so small. */
const BODY_LIMIT = '1mb';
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
export function createApp({ config, operations, version, distDir, fetch: send = fetch, proxySettings }: AppDeps): App {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  const auth = createAuth({ config, fetch: send });
  const proxy = createProxy({ config, operations, fetch: send, settings: proxySettings });

  // The server's own health. An upstream being down is shown in the UI, not here: the UI still serves.
  app.get('/healthz', (_req, res) => {
    res.json({ ok: true, version });
  });

  app.use(auth.router);

  app.get('/api/upstreams', auth.requirePerson, async (_req, res) => {
    res.set('cache-control', 'no-store').json(await readUpstreamStatus(config.upstreams, send));
  });

  app.post('/api/:upstream/graphql', auth.requirePerson, express.json({ limit: BODY_LIMIT }), (req, res) =>
    proxy.handle(req, res),
  );

  if (distDir !== undefined) {
    const serveUi = createStaticHandler(distDir);
    app.use((req, res, next) => {
      if (req.method !== 'GET' || isServerPath(req.path)) {
        next();
        return;
      }
      serveUi(req, res);
    });
  }

  return { app, proxy, auth };
}
