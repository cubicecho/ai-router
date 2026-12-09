import { id, moment } from '@cubicecho/server-kit/columns';
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { RunUsage } from '../../../protocol/worker.ts';
import { Harness, RunStatus } from '../../runs/vocabulary.ts';
import { isWordOf, wordsOf } from '../vocabulary-column.ts';
import { tasks } from './tasks.ts';
import { workers } from './workers.ts';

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
    /** What it spent, as its worker's finish reported it. */
    usage: jsonb('usage').$type<RunUsage>(),
    /**
     * The seq of the conversation's last message when it was claimed: it was handed every message up to this one. A
     * prompt with a seq at or below it came before the run; 0 for a conversation that was empty.
     */
    handedSeq: integer('handed_seq').notNull().default(0),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    /** Null while it runs. */
    endedAt: moment('ended_at'),
  },
  (table) => [
    index('idx_runs_task_id_started_at_id').on(table.taskId, table.startedAt, table.id),
    index('idx_runs_worker_id').on(table.workerId),
    check('ck_runs_status', isWordOf(table.status, RunStatus)),
    check('ck_runs_harness', isWordOf(table.harness, Harness)),
  ],
);

/** A run row as read. */
export type Run = typeof runs.$inferSelect;
