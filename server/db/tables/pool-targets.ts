import { id, timestamps } from '@cubicecho/server-kit/columns';
import { index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { pools } from './pools.ts';
import { providers } from './providers.ts';

/** One place a pool sends requests: a provider and its model. Deleting the provider takes it out of the pool. */
export const poolTargets = pgTable(
  'pool_targets',
  {
    id: id(),
    poolId: uuid('pool_id')
      .notNull()
      .references(() => pools.id, { onDelete: 'cascade' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    /** The model as the provider names it. */
    model: text('model').notNull(),
    /** Its place in the pool's order, from 0: round-robin's order, and least-busy's tie-break. */
    position: integer('position').notNull(),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_pool_targets_pool_id_position').on(table.poolId, table.position),
    uniqueIndex('uq_pool_targets_pool_id_provider_id_model').on(table.poolId, table.providerId, table.model),
    index('idx_pool_targets_provider_id').on(table.providerId),
  ],
);

/** A pool target row as read. */
export type PoolTarget = typeof poolTargets.$inferSelect;
