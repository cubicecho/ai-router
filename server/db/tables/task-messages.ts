import { id } from '@cubicecho/server-kit/columns';
import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { MessageRole } from '../../tasks/vocabulary.ts';
import { isWordOf, wordsOf } from '../vocabulary-column.ts';
import { runs } from './runs.ts';
import { tasks } from './tasks.ts';

/** One message of a task's conversation, from a person or the agent, in OpenAI chat's shape. */
export const taskMessages = pgTable(
  'task_messages',
  {
    id: id(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    /** Its place in the conversation, from 1. */
    seq: integer('seq').notNull(),
    role: text('role', { enum: wordsOf(MessageRole) }).notNull(),
    /** The message's content and any tool calls, as OpenAI chat has them. */
    content: jsonb('content').$type<unknown>().notNull(),
    /**
     * The run whose finish stored it: its answer, its tool calls, the steering it took. Null for a prompt (a message a
     * person or an app sent while no run held the task), and once that run is deleted.
     */
    runId: uuid('run_id').references(() => runs.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_task_messages_task_id_seq').on(table.taskId, table.seq),
    index('idx_task_messages_run_id').on(table.runId),
    check('ck_task_messages_role', isWordOf(table.role, MessageRole)),
    check('ck_task_messages_seq', sql`${table.seq} >= 1`),
  ],
);

/** A task message row as read. */
export type TaskMessage = typeof taskMessages.$inferSelect;
