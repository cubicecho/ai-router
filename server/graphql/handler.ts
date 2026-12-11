import { graphqlLogger, REQUEST_ID, useOperationLimits } from '@cubicecho/server-kit/graphql';
import type { GraphQLSchema } from 'graphql';
import { createYoga } from 'graphql-yoga';
import type { GraphQLContext } from './context.ts';

/** Where GraphQL is served. */
export const GRAPHQL_PATH = '/graphql';

/** What the handler is built from. */
export interface GraphQLHandlerDeps {
  /** The schema, which `/admin/mcp` serves too. */
  schema: GraphQLSchema;
  /** The one context every operation runs with, which `/admin/mcp` runs with too. */
  context: GraphQLContext;
  /** Turns GraphiQL off. Introspection stays on: there is no auth, so there is nobody to keep it from. */
  isProduction: boolean;
}

/**
 * Builds the Yoga handler for /graphql.
 *
 * @param deps - The schema, the context, and whether this is production.
 * @returns The Yoga instance, callable as Express middleware.
 */
export function createGraphQLHandler({ schema, context, isProduction }: GraphQLHandlerDeps) {
  return createYoga<Record<string, unknown>, GraphQLContext>({
    schema,
    graphqlEndpoint: GRAPHQL_PATH,
    graphiql: !isProduction,
    logging: graphqlLogger(),
    requestId: REQUEST_ID,
    plugins: [useOperationLimits()],
    context: () => context,
  });
}
