import { McpPool, type McpServerConfig, type ServerCapabilities, serversWith } from '@cubicecho/agent-mcp-pool';
import type { CallToolResult, Tool } from '@cubicecho/mcp-host';
import { eq } from 'drizzle-orm';
import { version } from '../config.ts';
import type { DB } from '../db/client.ts';
import { servers } from '../db/tables/servers.ts';
import { workspaceServers } from '../db/tables/workspace-servers.ts';
import { workspaces } from '../db/tables/workspaces.ts';
import { TOOLS_DEFAULTS, type ToolsSettings } from '../defaults.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { mergeInstructions } from './instructions.ts';
import { type NamedServer, namespaceResultLinks } from './namespace.ts';
import { type WorkspacePrompts, workspacePrompts } from './prompts-resources.ts';
import { CHILD_ENV, CLIENT_NAME, exactEnvTransport, poolRowOf, UnreachableServerError } from './server-rows.ts';
import { createServerRuntimes, type ServerRuntimes } from './server-runtime.ts';

/** What a workspace's tools are read from. */
export interface WorkspaceToolsDeps {
  db: DB;
  box: SecretBox;
}

/**
 * Every workspace's MCP offer, over one pool of connections to the servers, shared between requests. A command's child
 * is stopped once it has gone unused for a while, and started again by the next request that needs it.
 */
export interface WorkspaceTools {
  /**
   * Finds a workspace.
   *
   * @returns Its id, or null when no workspace has that slug.
   */
  workspaceId(workspaceSlug: string): Promise<string | null>;
  /**
   * Readies the workspace's servers for one request: reconciles the pool with the servers as stored, so a changed
   * row is redialled and a deleted one closed, then connects the workspace's servers that are not yet.
   *
   * @returns What the workspace offers that request.
   */
  open(workspaceId: string): Promise<WorkspaceOffer>;
  /** Each server's runtime in the pool, and its restart. */
  runtimes: ServerRuntimes;
  /** Closes every server's connection and child. Called once, on shutdown. */
  close(): Promise<void>;
}

/** What a workspace offers one request: its own servers' tools, prompts and resources, and nothing else. */
export interface WorkspaceOffer extends WorkspacePrompts {
  /**
   * `tools` always; `prompts`, `resources` and `completions` only when one of the workspace's connected servers
   * declared them.
   */
  capabilities: ServerCapabilities;
  /**
   * The instructions of the workspace's connected servers, merged: a `## <server>` section for each that gave some.
   * Undefined when none did.
   */
  instructions: string | undefined;
  /** The workspace's tools: its servers' as `<server>__<tool>`. */
  listTools(): Tool[];
  /**
   * Calls one of the workspace's tools. A failure is answered as a result with `isError`, never thrown. The URIs the
   * result links to or embeds come back as `<server>__<uri>`.
   */
  callTool(name: string, args: unknown, signal: AbortSignal): Promise<CallToolResult>;
}

/**
 * Words a failure for the client.
 *
 * @param error - What was thrown.
 * @returns A result with `isError`, its text the error's message.
 */
function failedResult(error: unknown): CallToolResult {
  const text = error instanceof Error ? error.message : String(error);
  return { content: [{ type: 'text', text }], isError: true };
}

/**
 * Builds the workspace's tools over a pool of the servers.
 *
 * @param deps - The database, and the box the servers' secrets are sealed with.
 * @param overrides - Tools settings to use instead of the defaults, such as a short idle time in a test.
 * @returns The workspace tools.
 */
export function createWorkspaceTools(
  { db, box }: WorkspaceToolsDeps,
  overrides: Partial<ToolsSettings> = {},
): WorkspaceTools {
  const { connectTimeoutMs, callTimeoutMs, commandIdleMs, runtimeErrorChars } = { ...TOOLS_DEFAULTS, ...overrides };
  /**
   * Reads every server as a row to dial. A row that can't be opened is left out, so the rest still work.
   *
   * @returns The rows.
   */
  const load = async (): Promise<McpServerConfig[]> => {
    const rows = await db.select().from(servers);
    return rows.flatMap((server) => {
      try {
        return [poolRowOf(server, box)];
      } catch (error) {
        if (error instanceof UnreachableServerError) {
          console.error(`[tools] left out ${error.message}`);
          return [];
        }
        throw error;
      }
    });
  };

  const pool = new McpPool({
    clientName: CLIENT_NAME,
    clientVersion: version(),
    load,
    // A server is started when a workspace's /mcp/w/<workspace> first needs it, and then kept for later requests.
    lazy: true,
    // The pool's idle clock runs from the start of a use and cuts off a call still running when it fires, so it waits
    // the longest a call may take as well: a command is stopped only after `commandIdleMs` with nothing running on it.
    // A url row turns it off (`poolRowOf`).
    idleTimeoutMs: commandIdleMs + callTimeoutMs,
    childEnv: CHILD_ENV,
    createTransport: exactEnvTransport,
    connectTimeoutMs,
    callTimeoutMs,
    log: {
      info: (message) => console.log(`[tools] ${message}`),
      error: (message) => console.error(`[tools] ${message}`),
    },
  });

  const runtimes = createServerRuntimes(pool, runtimeErrorChars);

  /**
   * Readies the workspace's servers. One that fails to connect stays in the answer, and offers nothing until it
   * connects.
   *
   * @param workspaceId - The workspace.
   * @returns The workspace's servers, by id and name.
   */
  const readyServers = async (workspaceId: string): Promise<NamedServer[]> => {
    await pool.sync();
    const rows = await db
      .select({ serverId: workspaceServers.serverId })
      .from(workspaceServers)
      .where(eq(workspaceServers.workspaceId, workspaceId));
    const ids = new Set(rows.map(({ serverId }) => serverId));
    await Promise.all([...ids].map((id) => pool.use(id, async () => undefined).catch(() => undefined)));
    return pool
      .state()
      .filter(({ id }) => ids.has(id))
      .map(({ id, slug }) => ({ id, name: slug }));
  };

  /**
   * Merges the instructions of the servers that are connected.
   *
   * @param servers - The workspace's servers.
   * @returns The merged instructions, or undefined when none of them gave any.
   */
  const instructionsOf = (servers: readonly NamedServer[]): string | undefined => {
    const nameOf = new Map(servers.map(({ id, name }) => [id, name]));
    return mergeInstructions(
      pool.state().flatMap(({ id, status, instructions }) => {
        const server = nameOf.get(id);
        const isSaying = server !== undefined && status === 'ready' && instructions !== undefined;
        return isSaying ? [{ server, instructions }] : [];
      }),
    );
  };

  /**
   * Lists the tools of some servers as the door offers them.
   *
   * @param scope - The servers' ids.
   * @returns Their tools.
   */
  const toolsOf = (scope: string[]): Tool[] => {
    const inScope = new Set(scope);
    return pool
      .state()
      .filter(({ id }) => inScope.has(id))
      .flatMap(({ tools }) => tools)
      .flatMap(({ qualified }) => {
        const info = pool.describe(qualified, { servers: scope });
        if (info === undefined) {
          return [];
        }
        const tool: Tool = {
          name: info.qualified,
          description: info.description,
          inputSchema: { ...info.inputSchema, type: 'object' },
          ...(info.title === undefined ? {} : { title: info.title }),
          ...(info.annotations === undefined ? {} : { annotations: info.annotations }),
        };
        return [tool];
      });
  };

  return {
    workspaceId: async (workspaceSlug) => {
      const [workspace] = await db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.slug, workspaceSlug));
      return workspace?.id ?? null;
    },

    open: async (workspaceId) => {
      const servers = await readyServers(workspaceId);
      const scope = servers.map(({ id }) => id);
      const declare = (capability: 'prompts' | 'resources' | 'completions') =>
        serversWith(pool.state(), capability).some(({ id }) => scope.includes(id)) ? { [capability]: {} } : {};
      return {
        ...workspacePrompts(pool, servers),
        capabilities: { tools: {}, ...declare('prompts'), ...declare('resources'), ...declare('completions') },
        instructions: instructionsOf(servers),
        listTools: () => toolsOf(scope),
        callTool: async (name, args, signal) => {
          try {
            const result = await pool.call(name, args, { servers: scope, raw: true, signal });
            const owner = servers.find(({ id }) => id === pool.describe(name, { servers: scope })?.serverId);
            return owner === undefined ? result : namespaceResultLinks(owner.name, result);
          } catch (error) {
            return failedResult(error);
          }
        },
      };
    },

    runtimes,

    close: () => pool.shutdown(),
  };
}
