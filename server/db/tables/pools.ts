import { id, timestamps } from '@cubicecho/server-kit/columns';
import { sql } from 'drizzle-orm';
import { boolean, check, doublePrecision, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { PoolAffinity, PoolStrategy } from '../../pools/vocabulary.ts';
import { isWordOf, wordsOf } from '../vocabulary-column.ts';

/** The smallest `max_load_factor`: a target may always hold the pool's average. */
export const MIN_LOAD_FACTOR = 1;

/** One model name on `/v1`, the pool's name, served by several targets: providers' models. */
export const pools = pgTable(
  'pools',
  {
    id: id(),
    /** What a caller sends as `model`. No `/`, so it never reads as a `<provider>/<model>`. */
    name: text('name').notNull(),
    /** Whether it is on. One turned off is left out of `/v1`, and can't be picked as a new runner's model. */
    enabled: boolean('enabled').notNull().default(true),
    /** How a request that no sticky key decides is placed. */
    strategy: text('strategy', { enum: wordsOf(PoolStrategy) })
      .notNull()
      .default(PoolStrategy.LeastBusy),
    /** Whether requests that share a key go to the same target. */
    affinity: text('affinity', { enum: wordsOf(PoolAffinity) })
      .notNull()
      .default(PoolAffinity.Sticky),
    /**
     * How far over the pool's average in-flight a sticky request's target may run before the request goes to the
     * next target its key ranks. Null sets no bound.
     */
    maxLoadFactor: doublePrecision('max_load_factor'),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_pools_name').on(table.name),
    check('ck_pools_name', sql`${table.name} ~ '^[A-Za-z0-9][A-Za-z0-9_-]*$'`),
    check('ck_pools_strategy', isWordOf(table.strategy, PoolStrategy)),
    check('ck_pools_affinity', isWordOf(table.affinity, PoolAffinity)),
    check('ck_pools_max_load_factor', sql`${table.maxLoadFactor} >= ${sql.raw(String(MIN_LOAD_FACTOR))}`),
  ],
);

/** A pool row as read. */
export type Pool = typeof pools.$inferSelect;
