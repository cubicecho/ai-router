import { integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { runs } from './runs.ts';

/** One event of a run, as agent-core shapes it: text, thinking, a tool call or result, a status, an error, usage. */
export const runEvents = pgTable(
  'run_events',
  {
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    /** Its place in the run, numbered by the app from 1. */
    seq: integer('seq').notNull(),
    /** agent-core's event kind, such as `text` or `tool_call`. */
    kind: text('kind').notNull(),
    data: jsonb('data').$type<unknown>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.runId, table.seq] })],
);
