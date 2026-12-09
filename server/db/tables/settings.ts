import { id, singleton, singletonRules, timestamps } from '@cubicecho/server-kit/columns';
import { boolean, pgTable, text } from 'drizzle-orm/pg-core';

/** The instance's own settings: one row. Never served whole; `app.features` reads the switches. */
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
    /** Whether the models part is on: `/v1`. */
    modelsEnabled: boolean('models_enabled').notNull().default(true),
    /** Whether the tools part is on: `/mcp/w/<workspace>`. */
    toolsEnabled: boolean('tools_enabled').notNull().default(true),
    /** Whether the agents part is on: `/agents`, root `/mcp`, `/workers` and `/runs`. */
    agentsEnabled: boolean('agents_enabled').notNull().default(true),
    ...timestamps(),
  },
  (table) => singletonRules('settings', table.singleton),
);

/** The settings row as read. */
export type Settings = typeof settings.$inferSelect;
