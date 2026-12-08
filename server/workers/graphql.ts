import { NO_FIELDS, type SchemaExtension } from '../graphql/schema-extension.ts';

/** Machines and workers in the schema: read and delete only, since workers make and update them when they dial in. */
export const workersGraphQL: SchemaExtension = {
  concept: 'workers',
  hiddenColumns: {},
  handWrittenTables: ['machines', 'workers'],
  writeHooks: {},
  constraintMessages: {},
  extend: NO_FIELDS,
};
