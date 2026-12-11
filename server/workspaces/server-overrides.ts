import { badInput, notFound } from '@cubicecho/server-kit/graphql';
import { and, eq } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import type { DB } from '../db/client.ts';
import { servers } from '../db/tables/servers.ts';
import { type WorkspaceServer, workspaceServers } from '../db/tables/workspace-servers.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import { type SecretEntry, sealedAfter } from '../graphql/secret-entries.ts';
import type { SealedEntries } from '../secrets/secret-box.ts';
import { refuseBuiltin } from '../servers/builtin.ts';

// A workspace's overrides of a server it uses: sealed env and headers set over the server's name by name, written
// only by `setWorkspaceServerEnv` and `setWorkspaceServerHeaders` and served only as names, and plain args and url in
// place of the server's. The tools door runs a link with any of them on an instance of its own.

const SERVER_OVERRIDES_SDL = parse(`
  extend type WorkspaceServer {
    "The names of the environment variables the workspace sets over the server's. Values are sealed and never served."
    envNames: [String!]!
    "The names of the headers the workspace sets over the server's. Values are sealed and never served."
    headerNames: [String!]!
  }

  extend type Mutation {
    """
    Replaces the environment a workspace sets over a server's, each value sealed at rest: a kept name stays as it was,
    a name left out goes. A name the server also sets takes the workspace's value.
    """
    setWorkspaceServerEnv(workspaceId: UUID!, serverId: UUID!, env: [SecretEntryInput!]!): WorkspaceServer!
    """
    Replaces the headers a workspace sets over a server's, each value sealed at rest: a kept name stays as it was, a
    name left out goes. A name the server also sets takes the workspace's value.
    """
    setWorkspaceServerHeaders(workspaceId: UUID!, serverId: UUID!, headers: [SecretEntryInput!]!): WorkspaceServer!
    """
    Sets the arguments and the url a workspace runs a server with in place of the server's. Null keeps the server's.
    """
    setWorkspaceServerOverrides(workspaceId: UUID!, serverId: UUID!, args: [String!], url: String): WorkspaceServer!
  }
`);

/** Which sealed column a field reads or writes. */
type SealedColumn = 'envSealed' | 'headersSealed';

/** A link as a generated read answers it: only the columns the query selected. */
type SelectedLink = Partial<WorkspaceServer>;

/** Which link a mutation writes. */
interface LinkArgs {
  workspaceId: string;
  serverId: string;
}

/** What `setWorkspaceServerOverrides` takes. */
interface OverridesArgs extends LinkArgs {
  args?: string[] | null;
  url?: string | null;
}

/** The schemes a url override may use. */
const HTTP_PROTOCOLS: readonly string[] = ['http:', 'https:'];

/**
 * Builds the condition that finds one link.
 *
 * @param link - The workspace and the server.
 * @returns The where clause.
 */
function linkWhere({ workspaceId, serverId }: LinkArgs) {
  return and(eq(workspaceServers.workspaceId, workspaceId), eq(workspaceServers.serverId, serverId));
}

/**
 * Refuses overrides of the built-in server, which is served by the app itself and never dialled.
 *
 * @param db - The database, or the write's transaction.
 * @param serverId - The server.
 * @throws BAD_USER_INPUT for the built-in server.
 */
async function refuseBuiltinLink(db: Pick<DB, 'select'>, serverId: string): Promise<void> {
  const [server] = await db.select({ kind: servers.kind }).from(servers).where(eq(servers.id, serverId));
  if (server !== undefined) {
    refuseBuiltin(server.kind, 'overridden by a workspace');
  }
}

/**
 * Reads the names of one sealed column, from the parent row when it carries it, otherwise from the database.
 *
 * @param parent - The link as resolved.
 * @param column - The sealed column.
 * @param context - The request's context.
 * @returns The names, sorted.
 * @throws BAD_USER_INPUT when the query selected neither the column nor the link's two ids.
 */
async function sealedNames(parent: SelectedLink, column: SealedColumn, { db }: GraphQLContext): Promise<string[]> {
  let entries: SealedEntries | undefined = parent[column];
  if (entries === undefined) {
    const { workspaceId, serverId } = parent;
    if (workspaceId === undefined || serverId === undefined) {
      throw badInput("Select the workspace server's workspaceId and serverId alongside its names.");
    }
    const [row] = await db
      .select({ entries: workspaceServers[column] })
      .from(workspaceServers)
      .where(linkWhere({ workspaceId, serverId }));
    entries = row?.entries ?? {};
  }
  return Object.keys(entries).sort();
}

/**
 * Replaces one sealed column of a link, keeping the stored values the write asks to keep.
 *
 * @param context - The request's context.
 * @param link - The workspace and the server.
 * @param column - The sealed column.
 * @param entries - The names, each with a new plain value or kept.
 * @returns The link as written.
 * @throws NOT_FOUND when the workspace doesn't use the server.
 */
async function replaceSealed(
  { db, box, serverSignals }: GraphQLContext,
  link: LinkArgs,
  column: SealedColumn,
  entries: SecretEntry[],
): Promise<WorkspaceServer> {
  await refuseBuiltinLink(db, link.serverId);
  const written = await db.transaction(async (tx) => {
    // Locked, so two writes that keep values never lose one another's.
    const [current] = await tx
      .select({ entries: workspaceServers[column] })
      .from(workspaceServers)
      .where(linkWhere(link))
      .for('update');
    if (current === undefined) {
      throw notFound('The workspace does not use that server.');
    }
    const [row] = await tx
      .update(workspaceServers)
      .set({ [column]: sealedAfter(box, current.entries, entries) })
      .where(linkWhere(link))
      .returning();
    if (row === undefined) {
      throw notFound('The workspace does not use that server.');
    }
    return row;
  });
  serverSignals.rowsChanged({ workspaceIds: [written.workspaceId] });
  return written;
}

/**
 * Checks a url override.
 *
 * @param url - The url given, or null to keep the server's.
 * @returns It, trimmed, or null.
 * @throws BAD_USER_INPUT for one that is not an http or https url.
 */
function checkedUrl(url: string | null | undefined): string | null {
  if (url == null) {
    return null;
  }
  const trimmed = url.trim();
  const isHttp = URL.canParse(trimmed) && HTTP_PROTOCOLS.includes(new URL(trimmed).protocol);
  if (!isHttp) {
    throw badInput(`"${trimmed}" is not an http or https url.`);
  }
  return trimmed;
}

/**
 * Sets a link's plain overrides.
 *
 * @param context - The request's context.
 * @param overrides - The link, and its args and url, null to keep the server's.
 * @returns The link as written.
 * @throws NOT_FOUND when the workspace doesn't use the server.
 */
async function setOverrides(
  { db, serverSignals }: GraphQLContext,
  { args, url, ...link }: OverridesArgs,
): Promise<WorkspaceServer> {
  await refuseBuiltinLink(db, link.serverId);
  const [row] = await db
    .update(workspaceServers)
    .set({ args: args ?? null, url: checkedUrl(url) })
    .where(linkWhere(link))
    .returning();
  if (row === undefined) {
    throw notFound('The workspace does not use that server.');
  }
  serverSignals.rowsChanged({ workspaceIds: [row.workspaceId] });
  return row;
}

/**
 * Adds the overrides' hand-written fields: the sealed names on `WorkspaceServer`, and the mutations that write them.
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
export function extendServerOverrides(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, SERVER_OVERRIDES_SDL);
  const linkFields = objectType(extended, 'WorkspaceServer').getFields();
  linkFields.envNames.resolve = (parent: SelectedLink, _args: unknown, context: GraphQLContext) =>
    sealedNames(parent, 'envSealed', context);
  linkFields.headerNames.resolve = (parent: SelectedLink, _args: unknown, context: GraphQLContext) =>
    sealedNames(parent, 'headersSealed', context);
  const mutations = objectType(extended, 'Mutation').getFields();
  mutations.setWorkspaceServerEnv.resolve = (
    _parent: unknown,
    { env, ...link }: LinkArgs & { env: SecretEntry[] },
    context: GraphQLContext,
  ) => replaceSealed(context, link, 'envSealed', env);
  mutations.setWorkspaceServerHeaders.resolve = (
    _parent: unknown,
    { headers, ...link }: LinkArgs & { headers: SecretEntry[] },
    context: GraphQLContext,
  ) => replaceSealed(context, link, 'headersSealed', headers);
  mutations.setWorkspaceServerOverrides.resolve = (_parent: unknown, args: OverridesArgs, context: GraphQLContext) =>
    setOverrides(context, args);
  return extended;
}
