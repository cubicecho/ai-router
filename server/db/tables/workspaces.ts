import { id, timestamps } from '@cubicecho/server-kit/columns';
import { sql } from 'drizzle-orm';
import { check, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { ToolMode } from '../../workspaces/vocabulary.ts';
import { isWordOf, wordsOf } from '../vocabulary-column.ts';

/** Where tasks get done, named by a slug in the URL (`/mcp/w/<slug>`). */
export const workspaces = pgTable(
  'workspaces',
  {
    id: id(),
    /** Its name in URLs: lower-case letters, digits and dashes, such as `default`. */
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    /** How its `/mcp/w/<slug>` offers its tools: every one (`list`), or `search_tools`, `load_tools` and `call_tool` (`loader`). */
    toolMode: text('tool_mode', { enum: wordsOf(ToolMode) })
      .notNull()
      .default(ToolMode.List),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_workspaces_slug').on(table.slug),
    check('ck_workspaces_slug', sql`${table.slug} ~ '^[a-z0-9][a-z0-9-]*$'`),
    check('ck_workspaces_tool_mode', isWordOf(table.toolMode, ToolMode)),
  ],
);

/** A workspace row as read. */
export type Workspace = typeof workspaces.$inferSelect;
