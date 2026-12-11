import { badInput } from '@cubicecho/server-kit/graphql';
import type { WriteHookPayload } from '@vantreeseba/drizzle-graphql';
import { and, eq } from 'drizzle-orm';
import { AGENTS_SERVER_NAME } from '../consts.ts';
import type { DB } from '../db/client.ts';
import { servers } from '../db/tables/servers.ts';
import { workspaceServers } from '../db/tables/workspace-servers.ts';
import { ServerKind } from './vocabulary.ts';

// The built-in `agents` server: ai-router's own `list_agents` and `run_agent`, made by every start, switched on per
// workspace like any server, and never edited or deleted.

/** What a write that would make, change or delete the built-in server is told. */
export const BUILTIN_REFUSED = `The built-in ${AGENTS_SERVER_NAME} server can't be added, edited or deleted: only turned on or off, and switched on or off in a workspace's Servers card.`;

/**
 * Makes the built-in `agents` server when there is none. Safe to run on every start. A server of another kind already
 * called `agents` keeps its name, and the built-in one is not made until it is renamed.
 *
 * @param db - The migrated database.
 * @returns Whether it made one.
 */
export async function ensureAgentsServer(db: DB): Promise<boolean> {
  const [existing] = await db
    .select({ id: servers.id })
    .from(servers)
    .where(eq(servers.kind, ServerKind.Builtin))
    .limit(1);
  if (existing !== undefined) {
    return false;
  }
  const made = await db
    .insert(servers)
    .values({ name: AGENTS_SERVER_NAME, kind: ServerKind.Builtin })
    .onConflictDoNothing()
    .returning({ id: servers.id });
  if (made.length === 0) {
    console.error(
      `[servers] a server is already called ${AGENTS_SERVER_NAME}: rename it, and the next start makes the built-in one.`,
    );
  }
  return made.length > 0;
}

/**
 * Whether a workspace has the built-in `agents` server switched on, and the server is turned on: it starts agents, so
 * its own agents take no work.
 *
 * @param db - The database.
 * @param workspaceId - The workspace.
 * @returns True when it has.
 */
export async function hasAgentsServer(db: DB, workspaceId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: servers.id })
    .from(workspaceServers)
    .innerJoin(servers, eq(servers.id, workspaceServers.serverId))
    .where(
      and(
        eq(workspaceServers.workspaceId, workspaceId),
        eq(servers.kind, ServerKind.Builtin),
        eq(servers.enabled, true),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * The workspaces that have the built-in `agents` server switched on, while it is turned on.
 *
 * @param db - The database.
 * @returns Their ids.
 */
export async function workspacesWithAgentsServer(db: DB): Promise<Set<string>> {
  const rows = await db
    .select({ workspaceId: workspaceServers.workspaceId })
    .from(workspaceServers)
    .innerJoin(servers, eq(servers.id, workspaceServers.serverId))
    .where(and(eq(servers.kind, ServerKind.Builtin), eq(servers.enabled, true)));
  return new Set(rows.map(({ workspaceId }) => workspaceId));
}

/**
 * Refuses a GraphQL write that would reach the built-in server, as a `restartServer` or a try does.
 *
 * @param kind - The server's kind.
 * @param what - What was asked, as "can't be <what>".
 * @throws BAD_USER_INPUT for the built-in server.
 */
export function refuseBuiltin(kind: string, what: string): void {
  if (kind === ServerKind.Builtin) {
    throw badInput(`The built-in ${AGENTS_SERVER_NAME} server can't be ${what}: it is served by the app itself.`);
  }
}

/** The built-in servers each write saw before it ran, by the field it runs for; null for a write that only turns servers on or off. */
const builtinBefore = new WeakMap<object, Set<string> | null>();

/** The one column a write may change on the built-in server: whether it is on. */
const SWITCH_COLUMN = 'enabled';

/**
 * Whether an update only turns servers on or off, which the built-in server takes like any.
 *
 * @param payload - The write.
 * @returns True for an update or updateMany whose every `set` holds `enabled` alone.
 */
function onlySwitches({ operation, args }: WriteHookPayload): boolean {
  const sets: unknown[] =
    operation === 'updateMany'
      ? (args.updates ?? []).map((entry: { set?: unknown }) => entry.set)
      : operation === 'update'
        ? [args.set]
        : [];
  return (
    sets.length > 0 &&
    sets.every(
      (set) => typeof set === 'object' && set !== null && Object.keys(set).every((key) => key === SWITCH_COLUMN),
    )
  );
}

/**
 * Notes which servers are built in before a write, so the write can be refused once it shows it reached one. A write
 * that only turns servers on or off is let through.
 *
 * @param payload - The write, before it runs.
 */
async function noteBuiltin(payload: WriteHookPayload): Promise<void> {
  const { tx, info } = payload;
  if (onlySwitches(payload)) {
    builtinBefore.set(info, null);
    return;
  }
  const rows: Array<{ id: string }> = await tx
    .select({ id: servers.id })
    .from(servers)
    .where(eq(servers.kind, ServerKind.Builtin));
  builtinBefore.set(info, new Set(rows.map(({ id }) => id)));
}

/**
 * Refuses a write that made, changed or deleted the built-in server. Thrown from the hook, it rolls the write back.
 *
 * @param payload - The write, with its rows' ids and kinds.
 * @throws BAD_USER_INPUT when one of its rows is or was the built-in server.
 */
function refuseBuiltinRows({ rows, info }: WriteHookPayload): void {
  const before = builtinBefore.get(info);
  if (before === null) {
    return;
  }
  const seen = before ?? new Set<string>();
  const written: Array<{ id: string; kind: string }> = rows;
  const reached = written.some(({ id, kind }) => kind === ServerKind.Builtin || seen.has(id));
  if (reached) {
    throw badInput(BUILTIN_REFUSED);
  }
}

/** The servers table's write hooks: every write that reaches the built-in server is refused, but turning it on or off. */
export const BUILTIN_WRITE_HOOKS = {
  before: noteBuiltin,
  after: refuseBuiltinRows,
  columns: ['id', 'kind'],
} as const;
