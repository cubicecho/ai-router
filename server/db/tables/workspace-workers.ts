import { index, pgTable, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { workers } from './workers.ts';
import { workspaces } from './workspaces.ts';

/**
 * A worker a workspace's agent loops may run on. A workspace with none runs on `local`, inside the router, so a set of
 * `local` alone is stored as none. Written only by a person (`setWorkspaceWorkers`). A worker a workspace names can't be
 * deleted.
 */
export const workspaceWorkers = pgTable(
  'workspace_workers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    workerId: uuid('worker_id')
      .notNull()
      .references(() => workers.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_workspace_workers_workspace_id_worker_id').on(table.workspaceId, table.workerId),
    index('idx_workspace_workers_worker_id').on(table.workerId),
  ],
);

/** A workspace's worker, as read. */
export type WorkspaceWorker = typeof workspaceWorkers.$inferSelect;
