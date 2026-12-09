import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import type { Run } from '../db/tables/runs.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import type { SchemaExtension } from '../graphql/schema-extension.ts';
import { selectedId } from '../graphql/selected-id.ts';
import type { RunEventRow } from '../tasks/live.ts';
import { readTimeline } from './timeline.ts';

const RUNS_SDL = parse(`
  extend type Run {
    "Every event of the run in order, with each stretch of thinking or output joined into one event carrying the seq of its last. Unpaged: a run's tokens are thousands of rows, and this reads them as a few."
    timeline: [RunEvent!]!
    "Whether the run's terminal is open on its worker, so Attach can reach it: true from its first output until its worker says Claude Code exited, a later run of the task takes the terminal over, or it is quiet for two hours. Held in the app's memory: false after a restart until the worker posts output again."
    terminalOpen: Boolean!
  }
`);

/**
 * Adds the runs' hand-written fields.
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
function extendRuns(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, RUNS_SDL);
  const fields = objectType(extended, 'Run').getFields();
  fields.timeline.resolve = (parent: Partial<Run>, _args: unknown, { db }: GraphQLContext): Promise<RunEventRow[]> =>
    readTimeline(db, selectedId(parent, 'run', 'timeline'));
  fields.terminalOpen.resolve = (parent: Partial<Run>, _args: unknown, { tasks }: GraphQLContext): boolean =>
    tasks.terminals.isOpen(selectedId(parent, 'run', 'terminalOpen'));
  return extended;
}

/** Runs and their events in the schema: read-only, since the workers' doors write them. */
export const runsGraphQL: SchemaExtension = {
  concept: 'runs',
  hiddenColumns: {},
  handWrittenTables: ['runs', 'runEvents'],
  writeHooks: {},
  constraintMessages: {},
  extend: extendRuns,
};
