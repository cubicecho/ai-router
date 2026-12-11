import { type ExecutionResult, type GraphQLSchema, graphql } from 'graphql';
import { createFeatureSwitches, type FeatureSwitches } from '../server/app/features.ts';
import { createSchema } from '../server/graphql/build-schema.ts';
import type { GraphQLContext } from '../server/graphql/context.ts';
import { createPoolBalancer, type PoolBalancer } from '../server/pools/balancer.ts';
import { createModelLists } from '../server/providers/model-lists.ts';
import type { SecretBox } from '../server/secrets/secret-box.ts';
import { createTaskRuntime, type TaskRuntime } from '../server/tasks/runtime.ts';
import { createWorkspaceTools, type WorkspaceTools } from '../server/tools/workspace-tools.ts';
import type { TestDb } from './helpers.ts';

// Runs operations against the served schema in-process, over the test database.

/** Each test database's schema, built once. */
const schemas = new WeakMap<TestDb, GraphQLSchema>();

/** The first error of a refused operation. */
export interface RefusedOperation {
  message: string;
  /** `extensions.code`, to compare with `ErrorCode`. */
  code: unknown;
}

/** Runs operations. */
export interface TestClient {
  /** Executes an operation and returns the raw result. */
  run: (query: string, variables?: Record<string, unknown>) => Promise<ExecutionResult>;
  /** Runs and returns `data`. Throws the first error's original cause, so a failure reads as the real bug. */
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields its own query asked for
  expectOk: (query: string, variables?: Record<string, unknown>) => Promise<any>;
  /** Runs and returns the first error. Throws on success. */
  expectError: (query: string, variables?: Record<string, unknown>) => Promise<RefusedOperation>;
}

/**
 * The schema over a test database, built once per database.
 *
 * @param db - The test database.
 * @returns The schema.
 */
export function schemaOf(db: TestDb): GraphQLSchema {
  const known = schemas.get(db);
  if (known !== undefined) {
    return known;
  }
  const schema = createSchema(db);
  schemas.set(db, schema);
  return schema;
}

/**
 * Makes a client over a test database.
 *
 * @param db - The test database.
 * @param box - The secret box mutations seal with.
 * @param [tasks] - The task runtime, for a test that follows its bus or channels; a fresh one otherwise.
 * @param [features] - The switches, for a test that reads them back; every part on otherwise.
 * @param [tools] - The servers' runtimes, trials, activity and signals, for a test that runs servers; an unused pool's
 *   otherwise.
 * @param [pools] - The pools' balancer, for a test that reads `poolLoad`; a fresh one otherwise.
 * @returns The client.
 */
export function createClient(
  db: TestDb,
  box: SecretBox,
  tasks?: TaskRuntime,
  features: FeatureSwitches = createFeatureSwitches(),
  tools: Pick<WorkspaceTools, 'runtimes' | 'trials' | 'activity' | 'signals'> = createWorkspaceTools({ db, box }),
  pools: PoolBalancer = createPoolBalancer(),
): TestClient {
  const contextValue: GraphQLContext = {
    db,
    box,
    tasks: tasks ?? createTaskRuntime({ db, publicUrl: 'http://localhost:3000' }),
    features,
    modelLists: createModelLists(box),
    pools,
    serverRuntimes: tools.runtimes,
    serverTrials: tools.trials,
    serverActivity: tools.activity,
    serverSignals: tools.signals,
  };
  const run: TestClient['run'] = (query, variables) =>
    graphql({ schema: schemaOf(db), source: query, contextValue, variableValues: variables });
  return {
    run,
    expectOk: async (query, variables) => {
      const result = await run(query, variables);
      const [first] = result.errors ?? [];
      if (first !== undefined) {
        throw first.originalError ?? first;
      }
      return result.data;
    },
    expectError: async (query, variables) => {
      const result = await run(query, variables);
      const [error] = result.errors ?? [];
      if (error === undefined) {
        throw new Error('Expected an error, got a successful result.');
      }
      return { message: error.message, code: error.extensions.code };
    },
  };
}
