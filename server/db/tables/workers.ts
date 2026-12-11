import { id, moment, timestamps } from '@cubicecho/server-kit/columns';
import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { machines } from './machines.ts';

/** A harness a worker offers, and the models it runs on it. */
export interface OfferedHarness {
  /** A `Harness` word. */
  name: string;
  models: string[];
}

/** A program on a machine that claims queued tasks and runs each as a child process. */
export const workers = pgTable(
  'workers',
  {
    id: id(),
    /** As it says in its hello. */
    name: text('name').notNull(),
    machineId: uuid('machine_id')
      .notNull()
      .references(() => machines.id, { onDelete: 'cascade' }),
    /** The worker program's release, from its hello. */
    version: text('version').notNull(),
    harnesses: jsonb('harnesses').$type<OfferedHarness[]>().notNull().default(sql`'[]'::jsonb`),
    /** The slugs of the workspaces it serves. Null for any workspace. */
    workspaces: jsonb('workspaces').$type<string[]>(),
    /** The names of its own MCP servers, from its hello. Only the names: their config stays on the worker. */
    localServers: jsonb('local_servers').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** The most runs it holds at once. */
    maxConcurrentRuns: integer('max_concurrent_runs').notNull(),
    /** When its channel last answered. Null before it ever dialled in. */
    lastSeenAt: moment('last_seen_at'),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_workers_name').on(table.name),
    index('idx_workers_machine_id').on(table.machineId),
    check('ck_workers_max_concurrent_runs', sql`${table.maxConcurrentRuns} >= 1`),
  ],
);

/** A worker row as read. */
export type Worker = typeof workers.$inferSelect;
