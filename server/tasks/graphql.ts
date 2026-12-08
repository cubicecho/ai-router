import { NO_FIELDS, type SchemaExtension } from '../graphql/schema-extension.ts';

/** Tasks and their conversations in the schema. A conversation is appended to by the app alone, which numbers it. */
export const tasksGraphQL: SchemaExtension = {
  concept: 'tasks',
  hiddenColumns: {},
  handWrittenTables: ['taskMessages'],
  writeHooks: {},
  constraintMessages: {},
  extend: NO_FIELDS,
};
