import { notFound } from '@cubicecho/server-kit/graphql';
import { asc, eq } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import { poolTargets } from '../db/tables/pool-targets.ts';
import { type Pool, pools } from '../db/tables/pools.ts';
import { providers } from '../db/tables/providers.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import type { SchemaExtension } from '../graphql/schema-extension.ts';
import type { TargetLoad } from './balancer.ts';
import { POOL_CONSTRAINT_MESSAGES, type SavePoolInput, savePool } from './save-pool.ts';
import { TargetOutcome } from './vocabulary.ts';

const POOLS_SDL = parse(`
  "One target of a pool, as savePool takes it."
  input PoolTargetInput {
    providerId: UUID!
    "The model as the provider names it, such as qwen3:32b."
    model: String!
  }

  "How the last request sent to a pool's target went."
  enum PoolTargetOutcome {
    ${Object.values(TargetOutcome).join('\n    ')}
  }

  "One target of a pool as /v1 sees it now. Kept in memory: a restart starts every count at zero."
  type PoolTargetLoad {
    providerId: UUID!
    providerName: String!
    "The model as the provider names it."
    model: String!
    "Its place in the pool's order, from 0."
    position: Int!
    "Whether its provider is on. A target whose provider is off is skipped."
    providerEnabled: Boolean!
    "The requests sent to it whose answer has not ended. Counted across every pool that lists it."
    inFlight: Int!
    "How the last request sent to it went: failed for a 5xx or a 429. Null when none has ended since the app started."
    lastOutcome: PoolTargetOutcome
    "When that request ended."
    lastOutcomeAt: DateTime
  }

  extend type Query {
    "Each target of a pool, in order, with its requests in flight and how its last request went."
    poolLoad(name: String!): [PoolTargetLoad!]!
  }

  extend type Mutation {
    """
    Makes a pool (no id) or changes one, and replaces its targets with the ones given, in order, in one transaction.
    Its name is a model on /v1: letters, digits, dashes and underscores, and no provider's name.
    """
    savePool(
      id: UUID
      name: String!
      strategy: PoolsStrategyEnum!
      affinity: PoolsAffinityEnum!
      "How far over the pool's average in-flight a sticky request's target may run. At least 1; null for no bound."
      maxLoadFactor: Float
      enabled: Boolean!
      targets: [PoolTargetInput!]!
    ): Pool!
  }
`);

/** What `poolLoad` takes. */
interface PoolLoadArgs {
  name: string;
}

/** One target's load, as `poolLoad` answers it. */
interface PoolTargetLoad extends TargetLoad {
  providerId: string;
  providerName: string;
  model: string;
  position: number;
  providerEnabled: boolean;
}

/**
 * Reads each target of a pool with its load.
 *
 * @param context - The request's context.
 * @param args - The pool's name.
 * @returns The targets, in order.
 * @throws NOT_FOUND for a name no pool has.
 */
async function poolLoad({ db, pools: balancer }: GraphQLContext, { name }: PoolLoadArgs): Promise<PoolTargetLoad[]> {
  const [pool] = await db.select({ id: pools.id }).from(pools).where(eq(pools.name, name));
  if (pool === undefined) {
    throw notFound(`There is no pool "${name}".`);
  }
  const rows = await db
    .select({
      providerId: poolTargets.providerId,
      providerName: providers.name,
      providerEnabled: providers.enabled,
      model: poolTargets.model,
      position: poolTargets.position,
    })
    .from(poolTargets)
    .innerJoin(providers, eq(providers.id, poolTargets.providerId))
    .where(eq(poolTargets.poolId, pool.id))
    .orderBy(asc(poolTargets.position));
  return rows.map((row) => ({ ...row, ...balancer.loadOf(row.providerId, row.model) }));
}

/**
 * Adds the pools' hand-written fields.
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
function extendPools(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, POOLS_SDL);
  const queries = objectType(extended, 'Query').getFields();
  queries.poolLoad.resolve = (_parent: unknown, args: PoolLoadArgs, context: GraphQLContext) => poolLoad(context, args);
  const mutations = objectType(extended, 'Mutation').getFields();
  mutations.savePool.resolve = (_parent: unknown, args: SavePoolInput, { db }: GraphQLContext): Promise<Pool> =>
    savePool(db, args);
  return extended;
}

/** Pools in the schema: generated reads and deletes, `savePool` for every write, and `poolLoad`. */
export const poolsGraphQL: SchemaExtension = {
  concept: 'pools',
  hiddenColumns: {},
  handWrittenTables: ['pools', 'poolTargets'],
  writeHooks: {},
  constraintMessages: POOL_CONSTRAINT_MESSAGES,
  extend: extendPools,
};
