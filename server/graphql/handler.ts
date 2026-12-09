import { graphqlLogger, REQUEST_ID, useOperationLimits } from '@cubicecho/server-kit/graphql';
import { createYoga } from 'graphql-yoga';
import type { DB } from '../db/client.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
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
  /** What the task mutations and subscriptions act on. */
  tasks: TaskRuntime;
}

/**
 * Builds the Yoga handler for /graphql.
 *
 * @param deps - The database, the secret box, whether this is production, and the task runtime.
 * @returns The Yoga instance, callable as Express middleware.
 */
export function createGraphQLHandler({ db, box, isProduction, tasks }: GraphQLHandlerDeps) {
  const context: GraphQLContext = { db, box, tasks };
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
