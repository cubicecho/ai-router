import { id } from '@cubicecho/server-kit/columns';
import { index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { providers } from './providers.ts';
import { spaces } from './spaces.ts';

/** A provider's model a space's tasks and apps may use. */
export const spaceModels = pgTable(
  'space_models',
  {
    id: id(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => spaces.id, { onDelete: 'cascade' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    /** The model as the provider names it, such as `qwen3:32b`. */
    model: text('model').notNull(),
  },
  (table) => [
    uniqueIndex('uq_space_models_space_id_provider_id_model').on(table.spaceId, table.providerId, table.model),
    index('idx_space_models_provider_id').on(table.providerId),
  ],
);
