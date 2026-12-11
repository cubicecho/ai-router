import { checkHealth, createStaticHandler, HTTP_DEFAULTS, HttpStatus } from '@cubicecho/server-kit/http';
import express, { type Express } from 'express';
import { ADMIN_MCP_PATH, createAdminMcpDoor } from './admin-mcp/door.ts';
import { AGENT_TOOLS_PATH, createAgentToolsDoor } from './agent-tools/door.ts';
import { createAgentsServer } from './agent-tools/tools.ts';
import { createFeatureSwitches, type FeatureSwitches, featureGate } from './app/features.ts';
import { Feature } from './app/vocabulary.ts';
import { version } from './config.ts';
import type { DB } from './db/client.ts';
import { AGENT_TOOLS_DEFAULTS } from './defaults.ts';
import { createSchema } from './graphql/build-schema.ts';
import type { GraphQLContext } from './graphql/context.ts';
import { createGraphQLHandler, GRAPHQL_PATH } from './graphql/handler.ts';
import { createModelsDoor, MODELS_PATH } from './models/door.ts';
import { createPoolBalancer } from './pools/balancer.ts';
import { createModelLists } from './providers/model-lists.ts';
import { createRunDoors, RUNS_PATH } from './runs/doors.ts';
import type { SecretBox } from './secrets/secret-box.ts';
import { createTaskRuntime, type TaskRuntime } from './tasks/runtime.ts';
import { createToolsDoor, TOOLS_PATH } from './tools/door.ts';
import { createUsageLog, type UsageLog } from './usage/log.ts';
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
  /**
   * Tasks, runs and workers: the live bus and the open channels. `index.ts` makes it, to recover runs at boot and end
   * the streams at shutdown. Left out, the app makes one.
   */
  tasks?: TaskRuntime;
  /**
   * Which parts of the app are on. `index.ts` reads them from the settings row; left out, every part is on. A part
   * that is off keeps its doors mounted and answers 404 on them.
   */
  features?: FeatureSwitches;
  /** Where `/v1` counts its answered calls. Left out, the app makes one; a test passes its own to wait on its writes. */
  usage?: UsageLog;
}

/** The Express app, and how to close what its doors keep open (MCP servers' children and connections). */
export type App = Express & {
  /**
   * Closes the doors' open connections and children, and waits for the last usage counts. Called once, on shutdown,
   * before the database closes.
   */
  closeDoors: () => Promise<void>;
  /** Starts the MCP servers kept warm. Called once, at boot; a write to the servers or their links warms them too. */
  warmServers: () => Promise<number>;
};

/**
 * Builds the Express app: /graphql, /admin/mcp, /healthz, the doors, and the web app.
 *
 * @param deps - What the app talks to.
 * @returns The app, not listening, with {@link App.closeDoors} for shutdown and {@link App.warmServers} for boot.
 */
export function createApp({ db, box, isProduction, staticDir, tasks, features, usage }: AppDeps): App {
  const app = express();
  app.disable('x-powered-by');
  const runtime = tasks ?? createTaskRuntime({ db });
  const switches = features ?? createFeatureSwitches();
  const modelLists = createModelLists(box);
  const pools = createPoolBalancer();
  const usageLog = usage ?? createUsageLog(db);
  // The built-in `agents` server: root `/mcp`'s two tools, served in-process by a workspace's `/mcp/w/<workspace>`.
  const builtin = createAgentsServer(runtime, AGENT_TOOLS_DEFAULTS);
  const tools = createToolsDoor({ db, box, builtin });
  const context: GraphQLContext = {
    db,
    box,
    tasks: runtime,
    features: switches,
    modelLists,
    pools,
    serverRuntimes: tools.runtimes,
    serverTrials: tools.trials,
    serverActivity: tools.activity,
    serverSignals: tools.signals,
  };
  const schema = createSchema(db);
  const graphql = createGraphQLHandler({ schema, context, isProduction });
  const adminMcp = createAdminMcpDoor({ schema, context });
  const agentsGate = featureGate(switches, Feature.Agents);

  // Yoga reads a body Express already parsed, so the size cap goes here. Over it: 413.
  app.use(GRAPHQL_PATH, express.json({ limit: HTTP_DEFAULTS.bodyLimit }));
  // `all`, not `use`: a mounted `use` strips the path, and Yoga matches its endpoint itself.
  app.all(GRAPHQL_PATH, (request, response) => graphql(request, response));
  // Management, as /graphql is: on whatever parts are on.
  app.all(ADMIN_MCP_PATH, express.json({ limit: HTTP_DEFAULTS.bodyLimit }), (request, response) =>
    adminMcp(request, response),
  );
  // Before the static handler, whose SPA fallback would answer 200 while the database is down.
  app.get(HEALTH_PATH, async (_request, response) => {
    const health = await checkHealth(db, version());
    response.status(health.ok ? HttpStatus.Ok : HttpStatus.ServiceUnavailable).json(health);
  });
  app.use(
    MODELS_PATH,
    featureGate(switches, Feature.Models),
    createModelsDoor({ db, box, modelLists, usage: usageLog, pools }),
  );
  app.use(TOOLS_PATH, featureGate(switches, Feature.Tools), tools);
  const agentTools = createAgentToolsDoor(runtime);
  // `all` on the exact path: a workspace's tools under `/mcp/w/` are another door.
  app.all(
    AGENT_TOOLS_PATH,
    agentsGate,
    express.json({ limit: AGENT_TOOLS_DEFAULTS.maxRequestBodyBytes }),
    (request, response) => agentTools(request, response),
  );
  app.use(WORKERS_PATH, agentsGate, createWorkerDoors(runtime));
  app.use(RUNS_PATH, agentsGate, createRunDoors(runtime));
  if (staticDir !== undefined) {
    app.use(createStaticHandler(staticDir));
  }
  const closeDoors = async (): Promise<void> => {
    await agentTools.close();
    await adminMcp.close();
    await tools.close();
    await usageLog.settle();
  };
  // With the tools part off, nothing would reach a warmed server.
  const warmServers = (): Promise<number> => (switches.current()[Feature.Tools] ? tools.warm() : Promise.resolve(0));
  return Object.assign(app, { closeDoors, warmServers });
}
