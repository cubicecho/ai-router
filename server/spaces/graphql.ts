import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import type { Space } from '../db/tables/spaces.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import type { SchemaExtension } from '../graphql/schema-extension.ts';
import { type SetSpaceRunnersInput, setSpaceRunners } from './runners.ts';

const SPACES_SDL = parse(`
  "A harness and a model, picked as one of a space's runners."
  input RunnerPick {
    "agent-core or claude."
    harness: String!
    "agent-core: <provider>/<model>, as the space's /v1 names it. claude: Claude Code's --model, such as sonnet."
    model: String!
  }

  extend type Mutation {
    "Replaces a space's runners with the picked set. A runner picked again keeps its id; each is named from its model; one is the default (left out: the old one while it is picked, else the first). The space's models become those of its agent-core runners."
    setSpaceRunners(space: String!, runners: [RunnerPick!]!, default: RunnerPick): Space!
  }
`);

/**
 * Adds the hand-written space mutations.
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
function extendSpaces(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, SPACES_SDL);
  const mutations = objectType(extended, 'Mutation').getFields();
  mutations.setSpaceRunners.resolve = (
    _parent: unknown,
    args: SetSpaceRunnersInput,
    { db }: GraphQLContext,
  ): Promise<Space> => setSpaceRunners(db, args);
  return extended;
}

/**
 * Spaces, their servers and workers in the schema: generated CRUD. Their runners and models are written only by
 * `setSpaceRunners`, which keeps the two in step; deletes stay generated.
 */
export const spacesGraphQL: SchemaExtension = {
  concept: 'spaces',
  hiddenColumns: {},
  handWrittenTables: ['spaceRunners', 'spaceModels'],
  writeHooks: {},
  constraintMessages: {
    uq_spaces_slug: 'A space with that slug already exists.',
    ck_spaces_slug: 'A slug is lower-case letters, digits and dashes, starting with a letter or digit.',
    uq_space_models_space_id_provider_id_model: 'The space already has that model.',
    uq_space_runners_space_id_name: 'The space already has a runner with that name.',
    uq_space_runners_space_id_default: 'The space already has a default runner.',
    ck_space_runners_harness: 'A runner runs on agent-core or claude.',
  },
  extend: extendSpaces,
};
