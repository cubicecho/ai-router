import { checkHealth, createStaticHandler, HTTP_DEFAULTS, HttpStatus } from '@cubicecho/server-kit/http';
import express, { type Express } from 'express';
import { version } from './config.ts';
import type { DB } from './db/client.ts';
import { createGraphQLHandler, GRAPHQL_PATH } from './graphql/handler.ts';
import { createRunDoors, RUNS_PATH } from './runs/doors.ts';
import type { SecretBox } from './secrets/secret-box.ts';
import { createSpaceDoors, SPACE_DOORS_PATH } from './spaces/doors.ts';
import { createWorkerDoors, WORKERS_PATH } from './workers/doors.ts';

/** Where health is answered. */
export const HEALTH_PATH = '/healthz';

/** What the app talks to. Tests pass PGlite and leave the web app out. */
export interface AppDeps {
  db: DB;
  box: SecretBox;
  isProduction: boolean;
  /** The built web app's directory. Left out in tests and in development, where Vite serves it. */
  staticDir?: string;
}

/** The Express app, and how to close what its doors keep open (MCP servers' children and connections). */
export type App = Express & {
  /** Closes the doors' open connections and children. Called once, on shutdown, before the database closes. */
  closeDoors: () => Promise<void>;
};

/**
 * Builds the Express app: /graphql, /healthz, the doors, and the web app.
 *
 * @param deps - What the app talks to.
 * @returns The app, not listening, with {@link App.closeDoors} for shutdown.
 */
export function createApp({ db, box, isProduction, staticDir }: AppDeps): App {
  const app = express();
  app.disable('x-powered-by');
  const graphql = createGraphQLHandler({ db, box, isProduction });

  // Yoga reads a body Express already parsed, so the size cap goes here. Over it: 413.
  app.use(GRAPHQL_PATH, express.json({ limit: HTTP_DEFAULTS.bodyLimit }));
  // `all`, not `use`: a mounted `use` strips the path, and Yoga matches its endpoint itself.
  app.all(GRAPHQL_PATH, (request, response) => graphql(request, response));
  // Before the static handler, whose SPA fallback would answer 200 while the database is down.
  app.get(HEALTH_PATH, async (_request, response) => {
    const health = await checkHealth(db, version());
    response.status(health.ok ? HttpStatus.Ok : HttpStatus.ServiceUnavailable).json(health);
  });
  const spaceDoors = createSpaceDoors({ db, box });
  app.use(SPACE_DOORS_PATH, spaceDoors);
  app.use(WORKERS_PATH, createWorkerDoors());
  app.use(RUNS_PATH, createRunDoors());
  if (staticDir !== undefined) {
    app.use(createStaticHandler(staticDir));
  }
  return Object.assign(app, { closeDoors: spaceDoors.close });
}
