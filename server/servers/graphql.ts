import { type McpServerConfig, probe } from '@cubicecho/agent-mcp-pool';
import { notFound } from '@cubicecho/server-kit/graphql';
import type { WriteHookPayload } from '@vantreeseba/drizzle-graphql';
import { eq } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import { AGENT_TOOL_LIST } from '../agent-tools/tools.ts';
import { version } from '../config.ts';
import { type Server, servers } from '../db/tables/servers.ts';
import { TOOLS_DEFAULTS } from '../defaults.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import type { SchemaExtension } from '../graphql/schema-extension.ts';
import { type SecretEntry, sealedAfter } from '../graphql/secret-entries.ts';
import { selectedId } from '../graphql/selected-id.ts';
import type { SealedEntries } from '../secrets/secret-box.ts';
import { CHILD_ENV, CLIENT_NAME, poolRowOf, UnreachableServerError } from '../tools/server-rows.ts';
import type { ServerRuntime } from '../tools/server-runtime.ts';
import { extendActivity } from './activity.ts';
import { BUILTIN_REFUSED, BUILTIN_WRITE_HOOKS, refuseBuiltin } from './builtin.ts';
import { extendTryIt } from './try-it.ts';
import { refuseTurnedOff } from './turned-off.ts';
import { ServerKind } from './vocabulary.ts';

const SERVERS_SDL = parse(`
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
    "A command's child's pid while it runs. Null for a url or built-in server, and while not running."
    pid: Int
    "When the running connection became ready. Null while not running, and for the built-in server."
    startedAt: DateTime
    "The end of the last error: the child's stderr, or why connecting failed. Null when none since a restart."
    lastError: String
    "The tools it offers, or offered last while stopped."
    toolCount: Int!
    "How many tool calls the app sent it."
    callCount: Int!
    "When the app sent it the last tool call. Null before the first."
    lastCallAt: DateTime
    "How many session handles are open on it. 0 for a server not isolated by handle."
    handles: Int!
  }

  extend type Mutation {
    "Replaces a server's environment, each value sealed at rest: a kept name stays as it was, a name left out goes."
    setServerEnv(id: UUID!, env: [SecretEntryInput!]!): Server!
    "Replaces the headers sent to a server, each value sealed at rest: a kept name stays as it was, a name left out goes."
    setServerHeaders(id: UUID!, headers: [SecretEntryInput!]!): Server!
    "Connects to a server as it is saved, lists its tools, and hangs up. The built-in server lists its own."
    testServer(id: ID!): ServerTest!
    "Closes the server's connection and child in the app's pool, so the next request that needs it starts it afresh. Refused while it is turned off, and for the built-in server."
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
 * Replaces one sealed column of a server, keeping the stored values the write asks to keep.
 *
 * @param context - The request's context.
 * @param id - The server.
 * @param column - The sealed column.
 * @param entries - The names, each with a new plain value or kept.
 * @returns The server as written.
 */
async function replaceSealed(
  { db, box, serverSignals }: GraphQLContext,
  id: string,
  column: SealedColumn,
  entries: SecretEntry[],
): Promise<Server> {
  const written = await db.transaction(async (tx) => {
    // Locked, so two writes that keep values never lose one another's.
    const [current] = await tx
      .select({ entries: servers[column], kind: servers.kind })
      .from(servers)
      .where(eq(servers.id, id))
      .for('update');
    if (current === undefined) {
      throw notFound('Server not found.');
    }
    refuseBuiltin(current.kind, column === 'envSealed' ? 'given an environment' : 'given headers');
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
  serverSignals.rowsChanged({ serverIds: [written.id] });
  return written;
}

/**
 * Tells the tools door's clients that servers they may list changed, once the write commits. A new server is in no
 * workspace yet, so only an update or a delete tells anyone.
 *
 * @param payload - The write: its rows, each with its id, and the resolver's context.
 */
function tellServersChanged({ rows, context, onCommit }: WriteHookPayload): void {
  const { serverSignals }: GraphQLContext = context;
  const serverIds: string[] = rows.map((row: Pick<Server, 'id'>) => row.id);
  onCommit(() => serverSignals.rowsChanged({ serverIds }));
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
  if (row.kind === ServerKind.Builtin) {
    return {
      ok: true,
      tools: AGENT_TOOL_LIST.map(({ name, description }) => ({ name, description: description ?? '' })),
      error: null,
    };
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
 * @throws NOT_FOUND when there is no such server, and CONFLICT when it is turned off.
 */
async function restartServer({ db, serverRuntimes }: GraphQLContext, id: string): Promise<ServerRuntime> {
  const [row] = await db
    .select({ id: servers.id, name: servers.name, enabled: servers.enabled, kind: servers.kind })
    .from(servers)
    .where(eq(servers.id, id));
  if (row === undefined) {
    throw notFound('Server not found.');
  }
  refuseBuiltin(row.kind, 'restarted');
  refuseTurnedOff(row);
  return serverRuntimes.restart(row.id);
}

/**
 * Reads a server's runtime: from the tools door's pool, or, for the built-in server, running while it is on.
 *
 * @param parent - The server as resolved.
 * @param context - The request's context.
 * @returns Its runtime.
 */
async function runtimeOf(parent: SelectedServer, { db, serverRuntimes }: GraphQLContext): Promise<ServerRuntime> {
  const id = selectedId(parent, 'server', 'runtime');
  let { kind, enabled } = parent;
  if (kind === undefined || enabled === undefined) {
    const [row] = await db
      .select({ kind: servers.kind, enabled: servers.enabled })
      .from(servers)
      .where(eq(servers.id, id));
    kind = row?.kind;
    enabled = row?.enabled;
  }
  return kind === ServerKind.Builtin
    ? serverRuntimes.builtinOf(id, AGENT_TOOL_LIST.length, enabled === true)
    : serverRuntimes.runtimeOf(id);
}

/**
 * Closes the instances of the servers a write turned off, once it has committed: the pooled one and every session
 * handle's. A server turned on again needs nothing, since the next request that needs it starts it.
 *
 * @param payload - The write: its rows, each with its id and whether it is on, and the resolver's context.
 */
function closeTurnedOff({ rows, context, onCommit }: WriteHookPayload): void {
  const { serverRuntimes }: GraphQLContext = context;
  const ids: string[] = rows
    .filter((row: Pick<Server, 'enabled'>) => !row.enabled)
    .map((row: Pick<Server, 'id'>) => row.id);
  onCommit(async () => {
    await Promise.all(ids.map((id) => serverRuntimes.restart(id)));
  });
}

/**
 * After servers are updated: closes the instances of those turned off, then tells the tools door's clients.
 *
 * @param payload - The write: its rows, each with its id and whether it is on, and the resolver's context.
 */
function afterUpdate(payload: WriteHookPayload): void {
  closeTurnedOff(payload);
  tellServersChanged(payload);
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
  serverFields.runtime.resolve = (parent: SelectedServer, _args: unknown, context: GraphQLContext) =>
    runtimeOf(parent, context);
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
  return extendActivity(extendTryIt(extended));
}

/**
 * Servers in the schema: generated CRUD without the sealed env and headers, and the mutations that set them. A write
 * that turns a server off closes its instances, and a change tells the tools door's clients. The built-in server is
 * read like any, and refused on every write but turning it on or off.
 */
export const serversGraphQL: SchemaExtension = {
  concept: 'servers',
  hiddenColumns: { servers: ['envSealed', 'headersSealed'] },
  handWrittenTables: [],
  writeHooks: {
    servers: {
      insert: BUILTIN_WRITE_HOOKS,
      upsert: BUILTIN_WRITE_HOOKS,
      update: {
        before: BUILTIN_WRITE_HOOKS.before,
        after: (payload) => {
          BUILTIN_WRITE_HOOKS.after(payload);
          afterUpdate(payload);
        },
        columns: ['id', 'kind', 'enabled'],
      },
      updateMany: {
        before: BUILTIN_WRITE_HOOKS.before,
        after: (payload) => {
          BUILTIN_WRITE_HOOKS.after(payload);
          afterUpdate(payload);
        },
        columns: ['id', 'kind', 'enabled'],
      },
      delete: {
        before: BUILTIN_WRITE_HOOKS.before,
        after: (payload) => {
          BUILTIN_WRITE_HOOKS.after(payload);
          tellServersChanged(payload);
        },
        columns: ['id', 'kind'],
      },
    },
  },
  constraintMessages: {
    uq_servers_name: 'A server with that name already exists.',
    ck_servers_reach: 'A url server needs its url, a command server its command, and the built-in server has neither.',
    uq_servers_builtin: BUILTIN_REFUSED,
  },
  extend: extendServers,
};
