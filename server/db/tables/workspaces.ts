import { id, timestamps } from '@cubicecho/server-kit/columns';
import { sql } from 'drizzle-orm';
import { check, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';

/** Where tasks get done, named by a slug in the URL (`/mcp/w/<slug>`). */
export const workspaces = pgTable(
  'workspaces',
  {
    id: id(),
    /** Its name in URLs: lower-case letters, digits and dashes, such as `default`. */
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_workspaces_slug').on(table.slug),
    check('ck_workspaces_slug', sql`${table.slug} ~ '^[a-z0-9][a-z0-9-]*$'`),
  ],
);

/** A workspace row as read. */
export type Workspace = typeof workspaces.$inferSelect;
