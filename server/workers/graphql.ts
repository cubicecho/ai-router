import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import type { Worker } from '../db/tables/workers.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import type { SchemaExtension } from '../graphql/schema-extension.ts';
import { selectedId } from '../graphql/selected-id.ts';

const WORKERS_SDL = parse(`
  extend type Worker {
    "Whether its channel is open now: it can be woken and steer its runs."
    online: Boolean!
  }
`);

/**
 * Adds the workers' hand-written fields.
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
function extendWorkers(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, WORKERS_SDL);
  const fields = objectType(extended, 'Worker').getFields();
  fields.online.resolve = (parent: Partial<Worker>, _args: unknown, { tasks }: GraphQLContext): boolean =>
    tasks.workers.isOnline(selectedId(parent, 'worker', 'online'));
  return extended;
}

/** Machines and workers in the schema: read and delete only, since workers make and update them when they dial in. */
export const workersGraphQL: SchemaExtension = {
  concept: 'workers',
  hiddenColumns: {},
  handWrittenTables: ['machines', 'workers'],
  writeHooks: {},
  constraintMessages: {},
  extend: extendWorkers,
};
