import { index, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { servers } from './servers.ts';
import { spaces } from './spaces.ts';

/** A server whose tools a space's tasks and apps may use. */
export const spaceServers = pgTable(
  'workspace_servers',
  {
    spaceId: uuid('workspace_id')
      .notNull()
      .references(() => spaces.id, { onDelete: 'cascade' }),
    serverId: uuid('server_id')
      .notNull()
      .references(() => servers.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.spaceId, table.serverId] }),
    index('idx_workspace_servers_server_id').on(table.serverId),
  ],
);
