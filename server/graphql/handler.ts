import { graphqlLogger, REQUEST_ID, useOperationLimits } from '@cubicecho/server-kit/graphql';
import { createYoga } from 'graphql-yoga';
import type { FeatureSwitches } from '../app/features.ts';
import type { DB } from '../db/client.ts';
import type { PoolBalancer } from '../pools/balancer.ts';
import type { ModelLists } from '../providers/model-lists.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
import type { ActivityLog } from '../tools/activity-log.ts';
import type { ServerRuntimes } from '../tools/server-runtime.ts';
import type { ServerSignals } from '../tools/server-signals.ts';
import type { ServerTrials } from '../tools/server-trials.ts';
import { createSchema } from './build-schema.ts';
import type { GraphQLContext } from './context.ts';

/** Where GraphQL is served. */
export const GRAPHQL_PATH = '/graphql';

/** What the handler is built from. */
export interface GraphQLHandlerDeps {
  db: DB;
  box: SecretBox;
  /** Turns GraphiQL off. Introspection stays on: there is no auth, so there is nobody to keep it from. */
  isProduction: boolean;
  /** What `Run.terminalOpen` and `Worker.online` read. */
  tasks: TaskRuntime;
  /** Which parts of the app are on. */
  features: FeatureSwitches;
  /** Each provider's model list, the one `/v1/models` reads. */
  modelLists: ModelLists;
  /** The pools' balancer, the one `/v1` picks targets with. */
  pools: PoolBalancer;
  /** The servers' runtimes in the tools door's pool. */
  serverRuntimes: ServerRuntimes;
  /** The servers' trials on the tools door's pool. */
  serverTrials: ServerTrials;
  /** The servers' activity logs on the tools door. */
  serverActivity: ActivityLog;
  /** Where a write to the servers or their links tells the tools door. */
  serverSignals: Pick<ServerSignals, 'rowsChanged'>;
}

/**
 * Builds the Yoga handler for /graphql.
 *
 * @param deps - The database, the secret box, whether this is production, the task runtime, the switches, the
 *   model lists, the pools' balancer, and the servers' runtimes, trials, activity and signals.
 * @returns The Yoga instance, callable as Express middleware.
 */
export function createGraphQLHandler({
  db,
  box,
  isProduction,
  tasks,
  features,
  modelLists,
  pools,
  serverRuntimes,
  serverTrials,
  serverActivity,
  serverSignals,
}: GraphQLHandlerDeps) {
  const context: GraphQLContext = {
    db,
    box,
    tasks,
    features,
    modelLists,
    pools,
    serverRuntimes,
    serverTrials,
    serverActivity,
    serverSignals,
  };
  return createYoga<Record<string, unknown>, GraphQLContext>({
    schema: createSchema(db),
    graphqlEndpoint: GRAPHQL_PATH,
    graphiql: !isProduction,
    logging: graphqlLogger(),
    requestId: REQUEST_ID,
    plugins: [useOperationLimits()],
    context: () => context,
  });
}
