import { createHttpHandler, type McpHttpHandler } from '@cubicecho/graphql-mcp';
import { toolOptions } from '@cubicecho/server-kit/mcp';
import type { GraphQLSchema } from 'graphql';
import { version } from '../config.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { ADMIN_HINTS, ADMIN_OPERATIONS, ADMIN_SELECTION_DEPTH, ADMIN_TOOLS } from './tools.ts';

// `/admin/mcp`: the management API as MCP tools, over the schema and context /graphql serves, so an agent can set the
// app up. Not root `/mcp`, which runs agents, nor `/mcp/w/<workspace>`, which serves a workspace's tools.

/** Where the door is mounted. */
export const ADMIN_MCP_PATH = '/admin/mcp';

/** The server's name, as clients show it. */
const SERVER_NAME = 'ai-router-admin';

/** What the door is built from: the instances /graphql serves. */
export interface AdminMcpDoorDeps {
  schema: GraphQLSchema;
  /** The one context every call runs with. There is no caller to read from the request: the MVP has no auth. */
  context: GraphQLContext;
}

/**
 * Builds the `/admin/mcp` handler. Both protocol eras, on one URL.
 *
 * @param deps - The schema and context /graphql serves.
 * @returns An Express-compatible handler with `close()`.
 */
export function createAdminMcpDoor({ schema, context }: AdminMcpDoorDeps): McpHttpHandler {
  return createHttpHandler({
    ...toolOptions({ hints: ADMIN_HINTS }),
    selectionDepth: ADMIN_SELECTION_DEPTH,
    schema,
    name: SERVER_NAME,
    version: version(),
    contextFromRequest: () => context,
    include: [...ADMIN_TOOLS],
    operations: ADMIN_OPERATIONS,
  });
}
