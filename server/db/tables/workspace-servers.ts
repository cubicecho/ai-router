import { sql } from 'drizzle-orm';
import { index, jsonb, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import type { SealedEntries } from '../../secrets/secret-box.ts';
import { servers } from './servers.ts';
import { workspaces } from './workspaces.ts';

/**
 * A server whose tools a workspace's tasks and apps may use, with the workspace's own overrides of its config. A link
 * with any override runs an instance of its own; one without shares the server's.
 */
export const workspaceServers = pgTable(
  'workspace_servers',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    serverId: uuid('server_id')
      .notNull()
      .references(() => servers.id, { onDelete: 'cascade' }),
    /** Env set over the server's, name by name: each value sealed. Never served; the names are, as `envNames`. */
    envSealed: jsonb('env_sealed').$type<SealedEntries>().notNull().default(sql`'{}'::jsonb`),
    /** Headers set over the server's, name by name: each value sealed. Never served; the names are, as `headerNames`. */
    headersSealed: jsonb('headers_sealed').$type<SealedEntries>().notNull().default(sql`'{}'::jsonb`),
    /** The command's arguments in place of the server's. Null keeps the server's. */
    args: jsonb('args').$type<string[]>(),
    /** Where a url server answers, in place of the server's url. Null keeps the server's. */
    url: text('url'),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.serverId] }),
    index('idx_workspace_servers_server_id').on(table.serverId),
  ],
);

/** A workspace's link to a server, as read. */
export type WorkspaceServer = typeof workspaceServers.$inferSelect;
