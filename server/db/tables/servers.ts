import { id, timestamps } from '@cubicecho/server-kit/columns';
import { sql } from 'drizzle-orm';
import { boolean, check, jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import type { SealedEntries } from '../../secrets/secret-box.ts';
import { ServerIsolation, ServerKind } from '../../servers/vocabulary.ts';
import { isWordOf, wordsOf } from '../vocabulary-column.ts';

/** An MCP server: a URL, or a command the app runs, with its secrets, and whether it is on; or the app's own built-in
 * `agents` server.
 */
export const servers = pgTable(
  'servers',
  {
    id: id(),
    /** What its tools are prefixed with in a workspace's `/mcp`, such as `github`. */
    name: text('name').notNull(),
    kind: text('kind', { enum: wordsOf(ServerKind) }).notNull(),
    /** Where it answers, for a `url` server. */
    url: text('url'),
    /** What starts it, for a `command` server. */
    command: text('command'),
    /** The command's arguments. */
    args: jsonb('args').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** The command's environment: each value sealed. Never served; the names are, as `envNames`. */
    envSealed: jsonb('env_sealed').$type<SealedEntries>().notNull().default(sql`'{}'::jsonb`),
    /** Headers sent to a `url` server: each value sealed. Never served; the names are, as `headerNames`. */
    headersSealed: jsonb('headers_sealed').$type<SealedEntries>().notNull().default(sql`'{}'::jsonb`),
    /** Whether its clients share one instance (`none`) or each opens its own by session handle (`handle`). */
    isolation: text('isolation', { enum: wordsOf(ServerIsolation) })
      .notNull()
      .default(ServerIsolation.None),
    /**
     * Whether the app starts it at boot, and whenever its row or links change, instead of on a workspace's first
     * request; a command server kept warm is also never stopped for idleness. Cold starts are the price it saves.
     */
    keepWarm: boolean('keep_warm').notNull().default(false),
    /** Whether it is on. One turned off is left out of every workspace's `/mcp`, and the app runs no instance of it. */
    enabled: boolean('enabled').notNull().default(true),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_servers_name').on(table.name),
    // There is one built-in server.
    uniqueIndex('uq_servers_builtin')
      .on(table.kind)
      .where(sql`${table.kind} = ${sql.raw(`'${ServerKind.Builtin}'`)}`),
    check('ck_servers_kind', isWordOf(table.kind, ServerKind)),
    check('ck_servers_isolation', isWordOf(table.isolation, ServerIsolation)),
    check(
      'ck_servers_reach',
      sql`(${table.kind} = ${sql.raw(`'${ServerKind.Url}'`)} and ${table.url} is not null) or (${table.kind} = ${sql.raw(`'${ServerKind.Command}'`)} and ${table.command} is not null) or (${table.kind} = ${sql.raw(`'${ServerKind.Builtin}'`)} and ${table.url} is null and ${table.command} is null)`,
    ),
  ],
);

/** A server row as read. */
export type Server = typeof servers.$inferSelect;
