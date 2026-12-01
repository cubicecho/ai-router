import { id, moment, timestamps } from '@cubicecho/server-kit/columns';
import { index, pgTable, text } from 'drizzle-orm/pg-core';

/** A pending proof: the hash of a sign-in link's token, until it is spent or expires. Owned by better-auth. */
export const verifications = pgTable(
  'verifications',
  {
    id: id(),
    /** What is being proved: the token's hash for a sign-in link. */
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: moment('expires_at').notNull(),
    ...timestamps(),
  },
  (table) => [index('idx_verifications_identifier').on(table.identifier)],
);

/** A verification row as read. */
export type Verification = typeof verifications.$inferSelect;
/** A verification row as inserted. */
export type NewVerification = typeof verifications.$inferInsert;
