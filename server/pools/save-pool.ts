import { badInput, notFound } from '@cubicecho/server-kit/graphql';
import { eq, inArray } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { violatedConstraint } from '../db/errors.ts';
import { poolTargets } from '../db/tables/pool-targets.ts';
import { MIN_LOAD_FACTOR, type Pool, pools } from '../db/tables/pools.ts';
import { providers } from '../db/tables/providers.ts';
import { POOLS_DEFAULTS } from '../defaults.ts';
import type { PoolAffinity, PoolStrategy } from './vocabulary.ts';

// A pool and its targets are written together, as one set, by `savePool`.

/** What a pool's name may be: as a provider's, with no `/`, so it never reads as a `<provider>/<model>`. */
const POOL_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** What a broken unique index or check constraint on the pools' tables is told as, by its name. */
export const POOL_CONSTRAINT_MESSAGES: Readonly<Record<string, string>> = Object.freeze({
  uq_pools_name: 'A pool with that name already exists.',
  ck_pools_name: 'A pool name is letters, digits, dashes and underscores, starting with a letter or digit.',
  ck_pools_strategy: 'A pool places requests least_busy, round_robin or random.',
  ck_pools_affinity: 'A pool is sticky or not (none).',
  ck_pools_max_load_factor: `A max load factor is at least ${MIN_LOAD_FACTOR}.`,
  uq_pool_targets_pool_id_provider_id_model: 'A pool lists each provider and model once.',
});

/** One target as `savePool` takes it. */
export interface PoolTargetInput {
  providerId: string;
  /** The model as the provider names it. */
  model: string;
}

/** `savePool`'s arguments. */
export interface SavePoolInput {
  /** The pool to change; left out, a new one is made. */
  id?: string | null;
  name: string;
  strategy: PoolStrategy;
  affinity: PoolAffinity;
  /** Null sets no bound. */
  maxLoadFactor?: number | null;
  enabled: boolean;
  /** Its targets, in order. */
  targets: readonly PoolTargetInput[];
}

/**
 * Checks a pool's name, load factor and targets.
 *
 * @param input - What was sent.
 * @returns The name and the targets, trimmed.
 * @throws BAD_USER_INPUT for a name that is no name, a load factor under the minimum, no targets or too many, an
 *   empty model or a target given twice.
 */
function checkedInput(input: SavePoolInput): { name: string; targets: PoolTargetInput[] } {
  const name = input.name.trim();
  if (!POOL_NAME.test(name)) {
    throw badInput(POOL_CONSTRAINT_MESSAGES.ck_pools_name ?? 'That is no pool name.');
  }
  const factor = input.maxLoadFactor ?? null;
  const isBadFactor = factor !== null && !(Number.isFinite(factor) && factor >= MIN_LOAD_FACTOR);
  if (isBadFactor) {
    throw badInput(POOL_CONSTRAINT_MESSAGES.ck_pools_max_load_factor ?? 'That is no load factor.');
  }
  if (input.targets.length === 0) {
    throw badInput('A pool needs at least one target.');
  }
  if (input.targets.length > POOLS_DEFAULTS.maxTargets) {
    throw badInput(`A pool has at most ${POOLS_DEFAULTS.maxTargets} targets.`);
  }
  const seen = new Set<string>();
  const targets = input.targets.map(({ providerId, model }) => {
    const trimmed = model.trim();
    if (trimmed === '') {
      throw badInput('A target needs a model.');
    }
    const key = `${providerId}\n${trimmed}`;
    if (seen.has(key)) {
      throw badInput(`The target ${trimmed} is given twice.`);
    }
    seen.add(key);
    return { providerId, model: trimmed };
  });
  return { name, targets };
}

/**
 * Turns a write's broken constraint into what a person is told.
 *
 * @param error - What the write threw.
 * @returns BAD_USER_INPUT for a constraint the person can fix; the error itself otherwise.
 */
function toldAs(error: unknown): unknown {
  const constraint = violatedConstraint(error);
  const message = constraint === null ? undefined : POOL_CONSTRAINT_MESSAGES[constraint];
  return message === undefined ? error : badInput(message);
}

/**
 * Makes or changes a pool and replaces its targets, in one transaction.
 *
 * @param db - The database.
 * @param input - The pool, its settings and its targets in order.
 * @returns The pool as written.
 * @throws NOT_FOUND for an id no pool has; BAD_USER_INPUT for a bad name, one a provider or another pool has, a bad
 *   load factor, no targets, or a target whose provider doesn't exist.
 */
export async function savePool(db: DB, input: SavePoolInput): Promise<Pool> {
  const { name, targets } = checkedInput(input);
  const values = {
    name,
    strategy: input.strategy,
    affinity: input.affinity,
    maxLoadFactor: input.maxLoadFactor ?? null,
    enabled: input.enabled,
  };
  try {
    return await db.transaction(async (tx) => {
      const [provider] = await tx.select({ id: providers.id }).from(providers).where(eq(providers.name, name));
      if (provider !== undefined) {
        throw badInput(`A provider is named "${name}": a pool needs a name of its own.`);
      }
      const providerIds = [...new Set(targets.map(({ providerId }) => providerId))];
      const known = await tx.select({ id: providers.id }).from(providers).where(inArray(providers.id, providerIds));
      const knownIds = new Set(known.map(({ id }) => id));
      if (providerIds.some((id) => !knownIds.has(id))) {
        throw badInput('A target names a provider that does not exist.');
      }
      const id = input.id ?? null;
      const [pool] =
        id === null
          ? await tx.insert(pools).values(values).returning()
          : await tx
              .update(pools)
              .set({ ...values, updatedAt: new Date() })
              .where(eq(pools.id, id))
              .returning();
      if (pool === undefined) {
        throw notFound('Pool not found.');
      }
      await tx.delete(poolTargets).where(eq(poolTargets.poolId, pool.id));
      await tx
        .insert(poolTargets)
        .values(targets.map((target, position) => ({ ...target, poolId: pool.id, position })));
      return pool;
    });
  } catch (error) {
    throw toldAs(error);
  }
}
