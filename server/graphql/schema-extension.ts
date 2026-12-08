import type { TableWriteHooks } from '@vantreeseba/drizzle-graphql';
import type { GraphQLSchema } from 'graphql';

/**
 * What one concept folder adds to the generated schema. Each folder exports one from its `graphql.ts`, and
 * `graphql/extensions.ts` lists them; `build-schema.ts` applies them all.
 */
export interface SchemaExtension {
  /** The concept, as its folder is named. */
  concept: string;
  /** Columns kept off the generated types and inputs, by table key and column key: every sealed secret. */
  hiddenColumns: Readonly<Record<string, readonly string[]>>;
  /** Tables whose rows only hand-written mutations or the doors create and change. Deletes stay generated. */
  handWrittenTables: readonly string[];
  /** Before and after hooks on the concept's tables, by table key. */
  writeHooks: Readonly<Record<string, TableWriteHooks>>;
  /** What a caller is told when a write breaks a unique index or check constraint, by its name. */
  constraintMessages: Readonly<Record<string, string>>;
  /** Adds the concept's hand-written types and fields (`extendSchema`, then resolvers). */
  extend: (schema: GraphQLSchema) => GraphQLSchema;
}

/** An extension that adds no fields, for a concept whose schema is all generated so far. */
export const NO_FIELDS = (schema: GraphQLSchema): GraphQLSchema => schema;
