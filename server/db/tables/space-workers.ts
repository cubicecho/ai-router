import { index, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { spaces } from './spaces.ts';
import { workers } from './workers.ts';

/** A worker a space's tasks may run on. */
export const spaceWorkers = pgTable(
  'workspace_workers',
  {
    spaceId: uuid('workspace_id')
      .notNull()
      .references(() => spaces.id, { onDelete: 'cascade' }),
    workerId: uuid('worker_id')
      .notNull()
      .references(() => workers.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.spaceId, table.workerId] }),
    index('idx_workspace_workers_worker_id').on(table.workerId),
  ],
);
