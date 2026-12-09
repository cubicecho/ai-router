import { index, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { servers } from './servers.ts';
import { workspaces } from './workspaces.ts';

/** A server whose tools a workspace's tasks and apps may use. */
export const workspaceServers = pgTable(
  'workspace_servers',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    serverId: uuid('server_id')
      .notNull()
      .references(() => servers.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.serverId] }),
    index('idx_workspace_servers_server_id').on(table.serverId),
  ],
);
