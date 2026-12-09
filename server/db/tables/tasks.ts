import { id, timestamps } from '@cubicecho/server-kit/columns';
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { TaskStatus } from '../../tasks/vocabulary.ts';
import { isWordOf, wordsOf } from '../vocabulary-column.ts';
import { workspaceRunners } from './workspace-runners.ts';
import { workspaces } from './workspaces.ts';

/** A session of work in a workspace: its conversation, a runner and a status. Its runs are its turns. */
export const tasks = pgTable(
  'tasks',
  {
    id: id(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    /** The caller's prompt, put before the conversation. Null for none. */
    systemPrompt: text('system_prompt'),
    status: text('status', { enum: wordsOf(TaskStatus) })
      .notNull()
      .default(TaskStatus.Queued),
    /** The runner it runs with. Null once that runner is deleted. */
    runnerId: uuid('runner_id').references(() => workspaceRunners.id, { onDelete: 'set null' }),
    /** What the last run's finish returned, for the next run to resume: Claude's session id for `claude`. */
    harnessSession: text('harness_session'),
    /** How many times it went back to the queue after its worker went away. */
    retries: integer('retries').notNull().default(0),
    ...timestamps(),
  },
  (table) => [
    index('idx_tasks_workspace_id_status').on(table.workspaceId, table.status),
    index('idx_tasks_runner_id').on(table.runnerId),
    check('ck_tasks_status', isWordOf(table.status, TaskStatus)),
    check('ck_tasks_retries', sql`${table.retries} >= 0`),
  ],
);

/** A task row as read. */
export type Task = typeof tasks.$inferSelect;
