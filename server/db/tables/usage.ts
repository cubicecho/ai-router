import { bigint, date, index, integer, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { providers } from './providers.ts';
import { workspaces } from './workspaces.ts';

/**
 * What `/v1` answered, counted per day, provider, model and workspace: one row each, added to by every answered call.
 * Deleting a provider or a workspace deletes its counts.
 */
export const usage = pgTable(
  'usage',
  {
    /** The day the calls were answered on, in UTC, as `YYYY-MM-DD`. */
    day: date('day', { mode: 'string' }).notNull(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    /** The model as the provider names it. */
    model: text('model').notNull(),
    /** The workspace the calls came through (`/v1/w/<slug>`); null for calls on `/v1` itself. */
    workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    /** The answered calls. */
    requests: integer('requests').notNull().default(0),
    /** The input tokens the provider said the calls took. */
    inputTokens: bigint('input_tokens', { mode: 'number' }).notNull().default(0),
    /** The output tokens the provider said the calls gave. */
    outputTokens: bigint('output_tokens', { mode: 'number' }).notNull().default(0),
  },
  (table) => [
    // One row per day, provider, model and workspace, the calls without a workspace included.
    unique('uq_usage_provider_id_model_day_workspace_id')
      .on(table.providerId, table.model, table.day, table.workspaceId)
      .nullsNotDistinct(),
    index('idx_usage_workspace_id').on(table.workspaceId),
    index('idx_usage_day').on(table.day),
  ],
);

/** A usage row as read. */
export type Usage = typeof usage.$inferSelect;
