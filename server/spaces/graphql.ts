import { NO_FIELDS, type SchemaExtension } from '../graphql/schema-extension.ts';

/** Spaces, their models, servers, runners and workers in the schema: all generated so far. */
export const spacesGraphQL: SchemaExtension = {
  concept: 'spaces',
  hiddenColumns: {},
  handWrittenTables: [],
  writeHooks: {},
  constraintMessages: {
    uq_spaces_slug: 'A space with that slug already exists.',
    ck_spaces_slug: 'A slug is lower-case letters, digits and dashes, starting with a letter or digit.',
    uq_space_models_space_id_provider_id_model: 'The space already has that model.',
    uq_space_runners_space_id_name: 'The space already has a runner with that name.',
    uq_space_runners_space_id_default: 'The space already has a default runner.',
    ck_space_runners_harness: 'A runner runs on agent-core or claude.',
  },
  extend: NO_FIELDS,
};
