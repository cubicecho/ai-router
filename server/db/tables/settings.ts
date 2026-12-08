import { id, singleton, singletonRules, timestamps } from '@cubicecho/server-kit/columns';
import { pgTable, text } from 'drizzle-orm/pg-core';

/** The instance's own settings: one row. Never served. */
export const settings = pgTable(
  'settings',
  {
    id: id(),
    singleton: singleton(),
    /**
     * The key the first start made to seal secrets with, used when `AI_ROUTER_SECRET_KEY` is unset. Kept here so it
     * survives a container's restart with Postgres as the only volume.
     */
    sealingKey: text('sealing_key'),
    ...timestamps(),
  },
  (table) => singletonRules('settings', table.singleton),
);

/** The settings row as read. */
export type Settings = typeof settings.$inferSelect;
