import type { GraphQLSchema } from 'graphql';
import type { SchemaExtension } from '../graphql/schema-extension.ts';

/**
 * Adds nothing: tasks have no hand-written fields.
 *
 * @param schema - The schema so far.
 * @returns It, unchanged.
 */
function extendTasks(schema: GraphQLSchema): GraphQLSchema {
  return schema;
}

/**
 * Tasks and their conversations in the schema: generated reads and deletes only. Tasks are made and moved through
 * `/agents` and root `/mcp`, which keep the conversation, the runs and the workers in step; a conversation is appended
 * to by the app alone, which numbers it.
 */
export const tasksGraphQL: SchemaExtension = {
  concept: 'tasks',
  hiddenColumns: {},
  handWrittenTables: ['tasks', 'taskMessages'],
  writeHooks: {},
  constraintMessages: {},
  extend: extendTasks,
};
