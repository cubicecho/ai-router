import { and, asc, eq } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { poolTargets } from '../db/tables/pool-targets.ts';
import { type Pool, pools } from '../db/tables/pools.ts';
import { providers } from '../db/tables/providers.ts';
import type { PoolCandidate } from './balancer.ts';

// The pools `/v1` serves: a pool's name is a model of its own there.

/** A pool that is on, with the targets a request can go to now. */
export interface PoolRoute {
  pool: Pool;
  /** Its targets whose provider is on, in the pool's order. Empty when there is none. */
  candidates: PoolCandidate[];
}

/**
 * Finds the pool a `model` names, with its targets whose provider is on.
 *
 * @param db - The database.
 * @param name - The `model` a caller sent.
 * @returns The pool and its candidates; undefined when no pool that is on has that name.
 */
export async function findPoolRoute(db: DB, name: string): Promise<PoolRoute | undefined> {
  const [pool] = await db
    .select()
    .from(pools)
    .where(and(eq(pools.name, name), eq(pools.enabled, true)));
  if (pool === undefined) {
    return undefined;
  }
  const rows = await db
    .select({ provider: providers, model: poolTargets.model })
    .from(poolTargets)
    .innerJoin(providers, eq(providers.id, poolTargets.providerId))
    .where(and(eq(poolTargets.poolId, pool.id), eq(providers.enabled, true)))
    .orderBy(asc(poolTargets.position));
  return { pool, candidates: rows };
}

/**
 * The pools that are on, as `/v1/models` lists them.
 *
 * @param db - The database.
 * @returns Their names, sorted.
 */
export async function listPoolNames(db: DB): Promise<string[]> {
  const rows = await db
    .select({ name: pools.name })
    .from(pools)
    .where(eq(pools.enabled, true))
    .orderBy(asc(pools.name));
  return rows.map(({ name }) => name);
}

/**
 * Tells whether a pool that is on has a name.
 *
 * @param db - The database.
 * @param name - The name.
 * @returns True when one does.
 */
export async function isPoolName(db: DB, name: string): Promise<boolean> {
  const [row] = await db
    .select({ id: pools.id })
    .from(pools)
    .where(and(eq(pools.name, name), eq(pools.enabled, true)));
  return row !== undefined;
}
