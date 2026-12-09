import { badInput, conflict } from '@cubicecho/server-kit/graphql';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import { version } from '../config.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import type { SchemaExtension } from '../graphql/schema-extension.ts';
import { countOpenRuns, type Features, featureRuleBroken, saveFeatures } from './features.ts';

const APP_SDL = parse(`
  "Which parts of the app are on. A part that is off answers 404 on its doors; the schema stays the same."
  type Features {
    "/v1: every provider's models."
    models: Boolean!
    "/mcp/w/<workspace>: a workspace's servers' tools."
    tools: Boolean!
    "/agents, root /mcp, /workers and /runs. Needs models and tools."
    agents: Boolean!
  }

  "The app itself."
  type App {
    "The running version."
    version: String!
    features: Features!
  }

  extend type Query {
    app: App!
  }

  extend type Mutation {
    "Switches the parts on and off. Agents need models and tools, one part stays on, and agents stay on while runs are open."
    setFeatures(models: Boolean!, tools: Boolean!, agents: Boolean!): Features!
  }
`);

/** What `app` answers. */
interface AppInfo {
  version: string;
  features: Features;
}

/**
 * Adds the app's own query and the switches' mutation.
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
function extendApp(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, APP_SDL);
  const queries = objectType(extended, 'Query').getFields();
  queries.app.resolve = (_parent: unknown, _args: unknown, { features }: GraphQLContext): AppInfo => ({
    version: version(),
    features: features.current(),
  });
  const mutations = objectType(extended, 'Mutation').getFields();
  mutations.setFeatures.resolve = async (
    _parent: unknown,
    next: Features,
    { db, features }: GraphQLContext,
  ): Promise<Features> => {
    const broken = featureRuleBroken(next);
    if (broken !== null) {
      throw badInput(broken);
    }
    const isTurningAgentsOff = features.current().agents && !next.agents;
    const openRuns = isTurningAgentsOff ? await countOpenRuns(db) : 0;
    if (openRuns > 0) {
      throw conflict(`${openRuns} ${openRuns === 1 ? 'run is' : 'runs are'} open; stop them first.`);
    }
    return saveFeatures(db, features, next);
  };
  return extended;
}

/** The app as a whole in the schema: its version and the parts switched on. The settings row stays unserved. */
export const appGraphQL: SchemaExtension = {
  concept: 'app',
  hiddenColumns: {},
  handWrittenTables: [],
  writeHooks: {},
  constraintMessages: {},
  extend: extendApp,
};
