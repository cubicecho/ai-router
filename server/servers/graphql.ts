import { type McpServerConfig, probe } from '@cubicecho/agent-mcp-pool';
import { badInput, notFound } from '@cubicecho/server-kit/graphql';
import { eq } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import { version } from '../config.ts';
import { type SealedEntries, type Server, servers } from '../db/tables/servers.ts';
import { TOOLS_DEFAULTS } from '../defaults.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import type { SchemaExtension } from '../graphql/schema-extension.ts';
import { selectedId } from '../graphql/selected-id.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { CHILD_ENV, CLIENT_NAME, poolRowOf, UnreachableServerError } from '../tools/server-rows.ts';
import type { ServerRuntime } from '../tools/server-runtime.ts';

const SERVERS_SDL = parse(`
  """
  A name and its value, sealed at rest; the value is never served. Give a new value, or keep the one stored under the
  name.
  """
  input SecretEntryInput {
    name: String!
    "The new value. Left out only with keep."
    value: String
    "Keeps the value stored under this name, unread. The name must have one."
    keep: Boolean = false
  }

  extend type Server {
    "The names of the command's environment variables. Their values are sealed and never served."
    envNames: [String!]!
    "The names of the headers sent to the server. Their values are sealed and never served."
    headerNames: [String!]!
    "What the server is doing in the app's pool now. Computed, not stored; its counts are since the app started."
    runtime: ServerRuntime!
  }

  "What a server is doing in the app's pool."
  enum ServerState {
    "Not connected: not needed yet, stopped for idleness, or restarted and not needed since."
    stopped
    "Connecting: a command's child starting, or a url's handshake."
    starting
    "Connected and offering its tools."
    running
    "Its last connect failed or its child crashed. A later request tries again."
    error
  }

  "A server's runtime in the app's pool. Counts are since the app started."
  type ServerRuntime {
    state: ServerState!
    "A command's child's pid while it runs. Null for a url server, and while not running."
    pid: Int
    "When the running connection became ready. Null while not running."
    startedAt: DateTime
    "The end of the last error: the child's stderr, or why connecting failed. Null when none since a restart."
    lastError: String
    "The tools it offers, or offered last while stopped."
    toolCount: Int!
    "How many tool calls the app sent it."
    callCount: Int!
    "When the app sent it the last tool call. Null before the first."
    lastCallAt: DateTime
  }

  extend type Mutation {
    "Replaces a server's environment, each value sealed at rest: a kept name stays as it was, a name left out goes."
    setServerEnv(id: UUID!, env: [SecretEntryInput!]!): Server!
    "Replaces the headers sent to a server, each value sealed at rest: a kept name stays as it was, a name left out goes."
    setServerHeaders(id: UUID!, headers: [SecretEntryInput!]!): Server!
    "Connects to a server as it is saved, lists its tools, and hangs up."
    testServer(id: ID!): ServerTest!
    "Closes the server's connection and child in the app's pool, so the next request that needs it starts it afresh."
    restartServer(id: UUID!): ServerRuntime!
  }

  "What testing a server found."
  type ServerTest {
    "Whether it connected and listed its tools."
    ok: Boolean!
    "Its tools, by the names the server gives them. Empty when it failed."
    tools: [ServerTool!]!
    "Why it failed, the child's stderr where it wrote any. Null when it worked."
    error: String
  }

  "One tool a server offers."
  type ServerTool {
    name: String!
    description: String!
  }
`);

/** One entry of `SecretEntryInput`. */
interface SecretEntry {
  name: string;
  value?: string | null;
  keep?: boolean | null;
}

/** What `testServer` answers. */
interface ServerTest {
  ok: boolean;
  tools: Array<{ name: string; description: string }>;
  error: string | null;
}

/** Which sealed column a field reads or writes. */
type SealedColumn = 'envSealed' | 'headersSealed';

/** A server as a generated read answers it: only the columns the query selected. */
type SelectedServer = Partial<Server>;

/**
 * Reads the names of one sealed column, from the parent row when it carries it, otherwise from the database.
 *
 * @param parent - The server as resolved.
 * @param column - The sealed column.
 * @param context - The request's context.
 * @returns The names, sorted.
 */
async function sealedNames(parent: SelectedServer, column: SealedColumn, { db }: GraphQLContext): Promise<string[]> {
  let entries: SealedEntries | undefined = parent[column];
  if (entries === undefined) {
    const id = selectedId(parent, 'server', column === 'envSealed' ? 'envNames' : 'headerNames');
    const [row] = await db.select({ entries: servers[column] }).from(servers).where(eq(servers.id, id));
    entries = row?.entries ?? {};
  }
  return Object.keys(entries).sort();
}

/**
 * The sealed entries a write leaves: each kept name with the value stored under it, still sealed and never opened, and
 * each other name with its new value sealed. A name left out is gone.
 *
 * @param box - Seals the new values.
 * @param stored - What the column holds now.
 * @param entries - What the write gives.
 * @returns The column's new value.
 * @throws BAD_USER_INPUT for a kept name with nothing stored, or a name with neither a value nor keep.
 */
function sealedAfter(box: SecretBox, stored: SealedEntries, entries: readonly SecretEntry[]): SealedEntries {
  const next: SealedEntries = {};
  for (const { name, value, keep } of entries) {
    const storedValue = stored[name];
    if (keep === true) {
      if (storedValue === undefined) {
        throw badInput(`${name} has no stored value to keep: give it one.`);
      }
      next[name] = storedValue;
      continue;
    }
    if (value == null) {
      throw badInput(`${name} needs a value, or keep to leave the stored one.`);
    }
    next[name] = box.seal(value);
  }
  return next;
}

/**
 * Replaces one sealed column of a server, keeping the stored values the write asks to keep.
 *
 * @param context - The request's context.
 * @param id - The server.
 * @param column - The sealed column.
 * @param entries - The names, each with a new plain value or kept.
 * @returns The server as written.
 */
async function replaceSealed(
  { db, box }: GraphQLContext,
  id: string,
  column: SealedColumn,
  entries: SecretEntry[],
): Promise<Server> {
  return db.transaction(async (tx) => {
    // Locked, so two writes that keep values never lose one another's.
    const [current] = await tx
      .select({ entries: servers[column] })
      .from(servers)
      .where(eq(servers.id, id))
      .for('update');
    if (current === undefined) {
      throw notFound('Server not found.');
    }
    const [row] = await tx
      .update(servers)
      .set({ [column]: sealedAfter(box, current.entries, entries), updatedAt: new Date() })
      .where(eq(servers.id, id))
      .returning();
    if (row === undefined) {
      throw notFound('Server not found.');
    }
    return row;
  });
}

/**
 * Tests a server as it is saved: connects, lists its tools and hangs up, touching no connection a workspace's `/mcp` holds.
 *
 * @param context - The request's context.
 * @param id - The server.
 * @returns What the test found.
 */
async function testServer({ db, box }: GraphQLContext, id: string): Promise<ServerTest> {
  const [row] = await db.select().from(servers).where(eq(servers.id, id));
  if (row === undefined) {
    throw notFound('Server not found.');
  }
  let config: McpServerConfig;
  try {
    config = poolRowOf(row, box);
  } catch (error) {
    if (error instanceof UnreachableServerError) {
      return { ok: false, tools: [], error: error.message };
    }
    throw error;
  }
  const found = await probe(
    config,
    { name: CLIENT_NAME, version: version() },
    {
      timeoutMs: TOOLS_DEFAULTS.testTimeoutMs,
      childEnv: CHILD_ENV,
      exactEnv: true,
    },
  );
  return {
    ok: found.ok,
    tools: found.tools.map(({ name, description }) => ({ name, description })),
    error: found.ok ? null : found.error,
  };
}

/**
 * Restarts a server in the tools door's pool.
 *
 * @param context - The request's context.
 * @param id - The server.
 * @returns Its runtime after the restart.
 */
async function restartServer({ db, serverRuntimes }: GraphQLContext, id: string): Promise<ServerRuntime> {
  const [row] = await db.select({ id: servers.id }).from(servers).where(eq(servers.id, id));
  if (row === undefined) {
    throw notFound('Server not found.');
  }
  return serverRuntimes.restart(row.id);
}

/**
 * Adds the servers' hand-written fields.
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
function extendServers(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, SERVERS_SDL);
  const serverFields = objectType(extended, 'Server').getFields();
  serverFields.envNames.resolve = (parent: SelectedServer, _args: unknown, context: GraphQLContext) =>
    sealedNames(parent, 'envSealed', context);
  serverFields.headerNames.resolve = (parent: SelectedServer, _args: unknown, context: GraphQLContext) =>
    sealedNames(parent, 'headersSealed', context);
  serverFields.runtime.resolve = (parent: SelectedServer, _args: unknown, { serverRuntimes }: GraphQLContext) =>
    serverRuntimes.runtimeOf(selectedId(parent, 'server', 'runtime'));
  const mutations = objectType(extended, 'Mutation').getFields();
  mutations.setServerEnv.resolve = (
    _parent: unknown,
    args: { id: string; env: SecretEntry[] },
    context: GraphQLContext,
  ) => replaceSealed(context, args.id, 'envSealed', args.env);
  mutations.testServer.resolve = (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
    testServer(context, args.id);
  mutations.restartServer.resolve = (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
    restartServer(context, args.id);
  mutations.setServerHeaders.resolve = (
    _parent: unknown,
    args: { id: string; headers: SecretEntry[] },
    context: GraphQLContext,
  ) => replaceSealed(context, args.id, 'headersSealed', args.headers);
  return extended;
}

/** Servers in the schema: generated CRUD without the sealed env and headers, and the mutations that set them. */
export const serversGraphQL: SchemaExtension = {
  concept: 'servers',
  hiddenColumns: { servers: ['envSealed', 'headersSealed'] },
  handWrittenTables: [],
  writeHooks: {},
  constraintMessages: {
    uq_servers_name: 'A server with that name already exists.',
    ck_servers_reach: 'A url server needs its url, and a command server its command.',
  },
  extend: extendServers,
};
