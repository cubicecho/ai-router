import { NO_FIELDS, type SchemaExtension } from '../graphql/schema-extension.ts';

/** Runs and their events in the schema: read-only, since the workers' doors write them. */
export const runsGraphQL: SchemaExtension = {
  concept: 'runs',
  hiddenColumns: {},
  handWrittenTables: ['runs', 'runEvents'],
  writeHooks: {},
  constraintMessages: {},
  extend: NO_FIELDS,
};
