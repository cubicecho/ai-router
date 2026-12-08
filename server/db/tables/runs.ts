import { id, moment } from '@cubicecho/server-kit/columns';
import { check, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { Harness, RunStatus } from '../../runs/vocabulary.ts';
import { isWordOf, wordsOf } from '../vocabulary-column.ts';
import { tasks } from './tasks.ts';
import { workers } from './workers.ts';

/** Tokens a run used, as agent-core reports them. */
export interface RunUsage {
  inputTokens?: number;
  outputTokens?: number;
  [key: string]: unknown;
}

/** One pickup of a task by a worker: from its claim to the end of that turn. */
export const runs = pgTable(
  'runs',
  {
    id: id(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    /** The worker that claimed it. Null once that worker is deleted. */
    workerId: uuid('worker_id').references(() => workers.id, { onDelete: 'set null' }),
    /** The worker's name when it claimed it, kept when the worker is gone. */
    workerName: text('worker_name').notNull(),
    /** A `Harness` word. */
    harness: text('harness').notNull(),
    model: text('model').notNull(),
    status: text('status', { enum: wordsOf(RunStatus) })
      .notNull()
      .default(RunStatus.Running),
    /** Why it failed. Null otherwise. */
    error: text('error'),
    usage: jsonb('usage').$type<RunUsage>(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    /** Null while it runs. */
    endedAt: moment('ended_at'),
  },
  (table) => [
    index('idx_runs_task_id').on(table.taskId),
    index('idx_runs_worker_id').on(table.workerId),
    check('ck_runs_status', isWordOf(table.status, RunStatus)),
    check('ck_runs_harness', isWordOf(table.harness, Harness)),
  ],
);

/** A run row as read. */
export type Run = typeof runs.$inferSelect;
