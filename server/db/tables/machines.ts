import { id, timestamps } from '@cubicecho/server-kit/columns';
import { pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';

/** A computer. It groups its workers. */
export const machines = pgTable(
  'machines',
  {
    id: id(),
    /** As its workers name it when they dial in. */
    name: text('name').notNull(),
    ...timestamps(),
  },
  (table) => [uniqueIndex('uq_machines_name').on(table.name)],
);

/** A machine row as read. */
export type Machine = typeof machines.$inferSelect;
