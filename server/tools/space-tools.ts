import { McpPool, type McpServerConfig } from '@cubicecho/agent-mcp-pool';
import type { CallToolResult, Tool } from '@cubicecho/mcp-host';
import { eq } from 'drizzle-orm';
import { version } from '../config.ts';
import type { DB } from '../db/client.ts';
import { servers } from '../db/tables/servers.ts';
import { spaceServers } from '../db/tables/space-servers.ts';
import { spaces } from '../db/tables/spaces.ts';
import { TOOLS_DEFAULTS } from '../defaults.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { CHILD_ENV, CLIENT_NAME, exactEnvTransport, poolRowOf, UnreachableServerError } from './server-rows.ts';

/** What joins a server's name to its tool's in a space's tool names. Never in an extra tool's name. */
export const TOOL_SEPARATOR = '__';

/** A tool a space offers beside its servers' tools, as `ExtraTools.list` describes it. */
export interface ExtraTool {
  name: string;
  description: string;
  inputSchema: object;
}

/** A tool call's answer, as `ExtraTools.call` gives it. */
export interface ExtraToolResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

/**
 * Tools added to every space's `/mcp` beside its servers' tools, such as `start_task`. The tasks implement it.
 */
export interface ExtraTools {
  /** Tools added to every space's /mcp beside its servers' tools, e.g. start_task. Names must not contain `__`. */
  list(spaceSlug: string): Promise<ExtraTool[]>;
  call(spaceSlug: string, name: string, args: unknown): Promise<ExtraToolResult>;
}

/** What a space's tools are read from. */
export interface SpaceToolsDeps {
  db: DB;
  box: SecretBox;
  extraTools?: ExtraTools;
}

/** Every space's tools, over one pool of connections to the servers, kept open and shared between requests. */
export interface SpaceTools {
  /**
   * Finds a space.
   *
   * @returns Its id, or null when no space has that slug.
   */
  spaceId(spaceSlug: string): Promise<string | null>;
  /** The space's tools: its servers' as `<server>__<tool>`, then the extra tools. */
  list(spaceId: string, spaceSlug: string): Promise<Tool[]>;
  /** Calls one of the space's tools. A failure is answered as a result with `isError`, never thrown. */
  call(spaceId: string, spaceSlug: string, name: string, args: unknown, signal: AbortSignal): Promise<CallToolResult>;
  /** Closes every server's connection and child. Called once, on shutdown. */
  close(): Promise<void>;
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
 * Builds the space's tools over a pool of the servers.
 *
 * @param deps - The database, the box the servers' secrets are sealed with, and the extra tools.
 * @returns The space tools.
 */
export function createSpaceTools({ db, box, extraTools }: SpaceToolsDeps): SpaceTools {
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
    // A server is started when a space's /mcp first needs it, and then kept for every later request.
    lazy: true,
    childEnv: CHILD_ENV,
    createTransport: exactEnvTransport,
    connectTimeoutMs: TOOLS_DEFAULTS.connectTimeoutMs,
    callTimeoutMs: TOOLS_DEFAULTS.callTimeoutMs,
    log: {
      info: (message) => console.log(`[tools] ${message}`),
      error: (message) => console.error(`[tools] ${message}`),
    },
  });

  /**
   * Reconciles the pool with the servers as stored, so a changed row is redialled and a deleted one closed, then
   * connects the space's servers that are not yet. A server that fails to connect is left out of the answer.
   *
   * @param spaceId - The space.
   * @returns The ids of the space's servers.
   */
  const readyServers = async (spaceId: string): Promise<string[]> => {
    await pool.sync();
    const rows = await db
      .select({ serverId: spaceServers.serverId })
      .from(spaceServers)
      .where(eq(spaceServers.spaceId, spaceId));
    const ids = rows.map(({ serverId }) => serverId);
    await Promise.all(ids.map((id) => pool.use(id, async () => undefined).catch(() => undefined)));
    return ids;
  };

  return {
    spaceId: async (spaceSlug) => {
      const [space] = await db.select({ id: spaces.id }).from(spaces).where(eq(spaces.slug, spaceSlug));
      return space?.id ?? null;
    },

    list: async (spaceId, spaceSlug) => {
      const ids = await readyServers(spaceId);
      const scope = new Set(ids);
      const serverTools = pool
        .state()
        .filter(({ id }) => scope.has(id))
        .flatMap(({ tools }) => tools)
        .flatMap(({ qualified }) => {
          const info = pool.describe(qualified, { servers: ids });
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
      const extra = (await extraTools?.list(spaceSlug)) ?? [];
      const extraListed = extra.map(
        ({ name, description, inputSchema }): Tool => ({
          name,
          description,
          inputSchema: { ...inputSchema, type: 'object' },
        }),
      );
      return [...serverTools, ...extraListed];
    },

    call: async (spaceId, spaceSlug, name, args, signal) => {
      try {
        const isServerTool = name.includes(TOOL_SEPARATOR);
        if (!isServerTool && extraTools !== undefined) {
          const { content, isError } = await extraTools.call(spaceSlug, name, args);
          return { content, ...(isError === undefined ? {} : { isError }) };
        }
        const ids = await readyServers(spaceId);
        return await pool.call(name, args, { servers: ids, raw: true, signal });
      } catch (error) {
        return failedResult(error);
      }
    },

    close: () => pool.shutdown(),
  };
}
