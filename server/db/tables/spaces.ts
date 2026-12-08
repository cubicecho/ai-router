import { id, timestamps } from '@cubicecho/server-kit/columns';
import { sql } from 'drizzle-orm';
import { check, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';

/** Where tasks get done, named by a slug in the URL (`/s/<slug>/…`). */
export const spaces = pgTable(
  'spaces',
  {
    id: id(),
    /** Its name in URLs: lower-case letters, digits and dashes, such as `default`. */
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    /** Put before every task's conversation. Null for none. */
    systemPrompt: text('system_prompt'),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_spaces_slug').on(table.slug),
    check('ck_spaces_slug', sql`${table.slug} ~ '^[a-z0-9][a-z0-9-]*$'`),
  ],
);

/** A space row as read. */
export type Space = typeof spaces.$inferSelect;
