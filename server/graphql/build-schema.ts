import { badInput, OPERATION_LIMIT_DEFAULTS } from '@cubicecho/server-kit/graphql';
import { buildSchema, defaultErrorMapper } from '@vantreeseba/drizzle-graphql';
import { GraphQLObjectType, GraphQLSchema } from 'graphql';
import type { DB } from '../db/client.ts';
import { violatedConstraint } from '../db/errors.ts';
import { SCHEMA_EXTENSIONS } from './extensions.ts';
import type { SchemaExtension } from './schema-extension.ts';

/** Tables only the server reads: the `settings` row holds the sealing key. */
const SERVER_TABLES = ['settings'];

/**
 * Adds an empty Mutation root when every generated write is off, so `extend type Mutation` has a target.
 *
 * @param schema - The generated schema.
 * @returns The schema, with a Mutation root.
 */
function withMutationRoot(schema: GraphQLSchema): GraphQLSchema {
  if (schema.getMutationType() != null) {
    return schema;
  }
  return new GraphQLSchema({ ...schema.toConfig(), mutation: new GraphQLObjectType({ name: 'Mutation', fields: {} }) });
}

/**
 * Adds an empty Subscription root, which the generated schema never has, so `extend type Subscription` has a target.
 *
 * @param schema - The schema with its Mutation root.
 * @returns The schema, with a Subscription root.
 */
function withSubscriptionRoot(schema: GraphQLSchema): GraphQLSchema {
  if (schema.getSubscriptionType() != null) {
    return schema;
  }
  return new GraphQLSchema({
    ...schema.toConfig(),
    subscription: new GraphQLObjectType({ name: 'Subscription', fields: {} }),
  });
}

/**
 * Turns a database error a person can fix into BAD_USER_INPUT, and leaves the rest to drizzle-graphql's masking.
 *
 * @param messages - What each constraint's breach is told as, by name.
 * @returns The error mapper.
 */
function mapDatabaseError(messages: Readonly<Record<string, string>>): (error: unknown) => unknown {
  return (error) => {
    const constraint = violatedConstraint(error);
    const message = constraint === null ? undefined : messages[constraint];
    return message === undefined ? defaultErrorMapper(error) : badInput(message);
  };
}

/**
 * Builds the served schema: drizzle-graphql's generated CRUD over every table but `settings`, shaped by each
 * concept's {@link SchemaExtension}, then each concept's hand-written fields.
 *
 * @param db - The database the resolvers query. Tests pass PGlite.
 * @param extensions - The concepts' parts, `SCHEMA_EXTENSIONS` unless a test says otherwise.
 * @returns The schema.
 */
export function createSchema(db: DB, extensions: readonly SchemaExtension[] = SCHEMA_EXTENSIONS): GraphQLSchema {
  const handWritten = new Set(extensions.flatMap((extension) => extension.handWrittenTables));
  const isGeneratedWrite = (table: string): boolean => !handWritten.has(table);
  const { schema: generated } = buildSchema(db, {
    prefixes: { insert: 'create', update: 'update', delete: 'delete' },
    // Table keys are plural (`workspaces`). Types and single-row fields are singular (Workspace, workspace).
    typeNameMapper: 'singularize',
    exclude: {
      tables: SERVER_TABLES,
      columns: Object.assign({}, ...extensions.map((extension) => extension.hiddenColumns)),
    },
    features: {
      insert: isGeneratedWrite,
      update: isGeneratedWrite,
      updateMany: isGeneratedWrite,
      delete: true,
      // Hooks read the root field's args, never a nested child's. Stated so nobody turns it on.
      nestedWrites: false,
    },
    limits: { defaultLimit: OPERATION_LIMIT_DEFAULTS.defaultPageSize, maxLimit: OPERATION_LIMIT_DEFAULTS.maxPageSize },
    complexity: true,
    onWrite: Object.assign({}, ...extensions.map((extension) => extension.writeHooks)),
    onError: mapDatabaseError(Object.assign({}, ...extensions.map((extension) => extension.constraintMessages))),
  });
  return extensions.reduce(
    (schema, extension) => extension.extend(schema),
    withSubscriptionRoot(withMutationRoot(generated)),
  );
}
