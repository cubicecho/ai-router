import { randomUUIDv7 } from 'node:crypto';
import { boolean, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './users.ts';

/**
 * A person's API key. Owned by better-auth's api-key plugin, which names the columns: only the key's hash is kept.
 * Deleting the row revokes the key.
 */
export const apikeys = pgTable(
  'apikeys',
  {
    // Not uuidv7() in the database: the router still supports Postgres 17.
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => randomUUIDv7()),
    configId: text('config_id').notNull().default('default'),
    /** What the key is for, for its owner. */
    name: text('name'),
    /** The key's first characters, in the clear, so a list can tell keys apart. */
    start: text('start'),
    /** Whose key it is. Its requests are theirs, and it goes when they do. */
    referenceId: uuid('reference_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    prefix: text('prefix'),
    /** The plugin's SHA-256 of the whole key. */
    key: text('key').notNull(),
    refillInterval: integer('refill_interval'),
    refillAmount: integer('refill_amount'),
    lastRefillAt: timestamp('last_refill_at', { withTimezone: true }),
    enabled: boolean('enabled').notNull().default(true),
    rateLimitEnabled: boolean('rate_limit_enabled').notNull().default(false),
    rateLimitTimeWindow: integer('rate_limit_time_window'),
    rateLimitMax: integer('rate_limit_max'),
    requestCount: integer('request_count').notNull().default(0),
    remaining: integer('remaining'),
    lastRequest: timestamp('last_request', { withTimezone: true }),
    /** null for a key that never expires. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    permissions: text('permissions'),
    metadata: text('metadata'),
  },
  (table) => [uniqueIndex('uq_apikeys_key').on(table.key), index('idx_apikeys_reference_id').on(table.referenceId)],
);

/** An API key row as read. */
export type ApiKey = typeof apikeys.$inferSelect;
/** An API key row as inserted. */
export type NewApiKey = typeof apikeys.$inferInsert;
