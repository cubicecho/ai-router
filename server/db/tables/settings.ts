import { id, moment, singleton, singletonRules } from '@cubicecho/server-kit/columns';
import { jsonb, pgTable } from 'drizzle-orm/pg-core';
import type { SavedSettings } from '../../core/settings.ts';

/**
 * The router's settings: one row or none, written only by an admin through `updateRouterSettings`. `values` holds
 * only the members an admin set, so the rest follow `ROUTER_DEFAULTS`; with no row, every member does. Read into the
 * snapshot, and served only through hand-written fields.
 */
export const settings = pgTable(
  'settings',
  {
    id: id(),
    singleton: singleton(),
    values: jsonb('values').$type<SavedSettings>().notNull().default({}),
    updatedAt: moment('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => singletonRules('settings', table.singleton),
);

/** The settings row as read. */
export type SettingsRow = typeof settings.$inferSelect;
