import { notFound, parseOrThrow } from '@cubicecho/server-kit/graphql';
import { eq } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import { z } from 'zod';
import { type Server, servers } from '../db/tables/servers.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import { selectedId } from '../graphql/selected-id.ts';
import { ActivityMethod } from './vocabulary.ts';

// A server's activity: its newest calls through the tools door and its tries by hand, from the in-memory log
// (`tools/activity-log.ts`).

const ACTIVITY_SDL = parse(`
  extend type Server {
    """
    The server's newest calls through a workspace's door and tries by hand, newest first. Kept in memory, so lost
    on restart, and never holding the server's sealed env or headers. Filtered by method (tools/call,
    resources/read, prompts/get, completion/complete) and by outcome.
    """
    activity(limit: Int, method: String, ok: Boolean): [ServerActivity!]!
  }

  extend type Mutation {
    "Forgets a server's activity. Answers how many entries there were."
    clearServerActivity(id: UUID!): Int!
  }

  "Where a call in a server's activity came from."
  enum ServerActivityVia {
    "A client of a workspace's /mcp/w/<workspace>, a run's agent among them."
    workspace
    "A try by hand from the server's page."
    try
  }

  "One call in a server's activity. Each value is capped in size."
  type ServerActivity {
    "Tells it from every other entry since the app started; a later call has a higher one."
    id: Int!
    "When the call was made."
    at: DateTime!
    via: ServerActivityVia!
    "The slug of the workspace whose door it came through. Null for a try."
    workspace: String
    "The MCP method: tools/call, resources/read, prompts/get or completion/complete."
    method: String!
    "The tool's or prompt's name, or the resource's URI, as the server knows it."
    target: String!
    "Whether the server answered without an error. A tool's isError result is a failure."
    ok: Boolean!
    "How long it took, in milliseconds, an instance's start included."
    durationMs: Int!
    "What the server was asked. A string when it was too long to keep whole."
    params: JSON
    "What it answered. A string when it was too long to keep whole; null when it answered nothing."
    result: JSON
    "Why it failed. Null when it worked."
    error: String
  }
`);

/** What `Server.activity` is asked. */
const ACTIVITY_ARGS = z.object({
  limit: z.number().int().positive().nullish(),
  method: z.enum(Object.values(ActivityMethod)).nullish(),
  ok: z.boolean().nullish(),
});

/**
 * Adds a server's activity and its clearing.
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
export function extendActivity(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, ACTIVITY_SDL);
  const serverFields = objectType(extended, 'Server').getFields();
  serverFields.activity.resolve = (parent: Partial<Server>, args: unknown, { serverActivity }: GraphQLContext) => {
    const { limit, method, ok } = parseOrThrow(ACTIVITY_ARGS, args, "The activity's filter");
    return serverActivity.list(selectedId(parent, 'server', 'activity'), {
      limit: limit ?? undefined,
      method: method ?? undefined,
      ok: ok ?? undefined,
    });
  };
  const mutations = objectType(extended, 'Mutation').getFields();
  mutations.clearServerActivity.resolve = async (
    _parent: unknown,
    args: { id: string },
    { db, serverActivity }: GraphQLContext,
  ) => {
    const [row] = await db.select({ id: servers.id }).from(servers).where(eq(servers.id, args.id));
    if (row === undefined) {
      throw notFound('Server not found.');
    }
    return serverActivity.clear(row.id);
  };
  return extended;
}
