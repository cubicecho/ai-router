import { index, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { workers } from './workers.ts';
import { workspaces } from './workspaces.ts';

/** A worker a workspace's tasks may run on. */
export const workspaceWorkers = pgTable(
  'workspace_workers',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    workerId: uuid('worker_id')
      .notNull()
      .references(() => workers.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.workerId] }),
    index('idx_workspace_workers_worker_id').on(table.workerId),
  ],
);
