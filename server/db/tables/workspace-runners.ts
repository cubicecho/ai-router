import { id, timestamps } from '@cubicecho/server-kit/columns';
import { sql } from 'drizzle-orm';
import { boolean, check, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { Harness } from '../../runs/vocabulary.ts';
import { isWordOf } from '../vocabulary-column.ts';
import { machines } from './machines.ts';
import { workers } from './workers.ts';
import { workspaces } from './workspaces.ts';

/** A way a workspace's tasks run: a harness and a model, optionally tied to a worker or a machine. */
export const workspaceRunners = pgTable(
  'workspace_runners',
  {
    id: id(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    /** What the runner picker and `/v1`'s `model` call it, such as `claude-opus`. */
    name: text('name').notNull(),
    /** A `Harness` word. Plain text in GraphQL, since `agent-core` is no GraphQL enum value. */
    harness: text('harness').notNull(),
    /** The model the harness runs. */
    model: text('model').notNull(),
    /** Only this worker runs it. Null for any of the workspace's workers. */
    workerId: uuid('worker_id').references(() => workers.id, { onDelete: 'set null' }),
    /** Only this machine's workers run it. Null for any machine. */
    machineId: uuid('machine_id').references(() => machines.id, { onDelete: 'set null' }),
    /** The runner a new task gets when none is picked. At most one per workspace. */
    isDefault: boolean('is_default').notNull().default(false),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_workspace_runners_workspace_id_name').on(table.workspaceId, table.name),
    uniqueIndex('uq_workspace_runners_workspace_id_default').on(table.workspaceId).where(sql`${table.isDefault}`),
    index('idx_workspace_runners_worker_id').on(table.workerId),
    index('idx_workspace_runners_machine_id').on(table.machineId),
    check('ck_workspace_runners_harness', isWordOf(table.harness, Harness)),
  ],
);

/** A runner row as read. */
export type WorkspaceRunner = typeof workspaceRunners.$inferSelect;
