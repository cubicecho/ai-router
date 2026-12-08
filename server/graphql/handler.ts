import { graphqlLogger, REQUEST_ID, useOperationLimits } from '@cubicecho/server-kit/graphql';
import { createYoga } from 'graphql-yoga';
import type { DB } from '../db/client.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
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
}

/**
 * Builds the Yoga handler for /graphql.
 *
 * @param deps - The database, the secret box and whether this is production.
 * @returns The Yoga instance, callable as Express middleware.
 */
export function createGraphQLHandler({ db, box, isProduction }: GraphQLHandlerDeps) {
  const context: GraphQLContext = { db, box };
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
