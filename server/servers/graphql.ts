import { type McpServerConfig, probe } from '@cubicecho/agent-mcp-pool';
import { notFound } from '@cubicecho/server-kit/graphql';
import { eq } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import { version } from '../config.ts';
import { type SealedEntries, type Server, servers } from '../db/tables/servers.ts';
import { TOOLS_DEFAULTS } from '../defaults.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import type { SchemaExtension } from '../graphql/schema-extension.ts';
import { selectedId } from '../graphql/selected-id.ts';
import { sealEntries } from '../secrets/secret-box.ts';
import { CHILD_ENV, CLIENT_NAME, poolRowOf, UnreachableServerError } from '../tools/server-rows.ts';

const SERVERS_SDL = parse(`
  "A name and its value, written once and sealed at rest. The value is never served."
  input SecretEntryInput {
    name: String!
    value: String!
  }

  extend type Server {
    "The names of the command's environment variables. Their values are sealed and never served."
    envNames: [String!]!
    "The names of the headers sent to the server. Their values are sealed and never served."
    headerNames: [String!]!
  }

  extend type Mutation {
    "Replaces a server's environment, each value sealed at rest."
    setServerEnv(id: UUID!, env: [SecretEntryInput!]!): Server!
    "Replaces the headers sent to a server, each value sealed at rest."
    setServerHeaders(id: UUID!, headers: [SecretEntryInput!]!): Server!
    "Connects to a server as it is saved, lists its tools, and hangs up."
    testServer(id: ID!): ServerTest!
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
  value: string;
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
 * Replaces one sealed column of a server.
 *
 * @param context - The request's context.
 * @param id - The server.
 * @param column - The sealed column.
 * @param entries - The new names and plain values.
 * @returns The server as written.
 */
async function replaceSealed(
  { db, box }: GraphQLContext,
  id: string,
  column: SealedColumn,
  entries: SecretEntry[],
): Promise<Server> {
  const plain = Object.fromEntries(entries.map(({ name, value }) => [name, value]));
  const [row] = await db
    .update(servers)
    .set({ [column]: sealEntries(box, plain), updatedAt: new Date() })
    .where(eq(servers.id, id))
    .returning();
  if (row === undefined) {
    throw notFound('Server not found.');
  }
  return row;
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
  const mutations = objectType(extended, 'Mutation').getFields();
  mutations.setServerEnv.resolve = (
    _parent: unknown,
    args: { id: string; env: SecretEntry[] },
    context: GraphQLContext,
  ) => replaceSealed(context, args.id, 'envSealed', args.env);
  mutations.testServer.resolve = (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
    testServer(context, args.id);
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
