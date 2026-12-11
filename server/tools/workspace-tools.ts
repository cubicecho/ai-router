import { randomBytes } from 'node:crypto';
import {
  type CallOptions,
  type ElicitHandler,
  McpPool,
  type McpServerConfig,
  qualify,
  type ServerCapabilities,
  serversWith,
  type ToolInfo,
} from '@cubicecho/agent-mcp-pool';
import type { CallToolResult, McpExtension, McpServer, Tool } from '@cubicecho/mcp-host';
import { and, eq, ne } from 'drizzle-orm';
import { version } from '../config.ts';
import type { DB } from '../db/client.ts';
import { type Server, servers } from '../db/tables/servers.ts';
import { workspaceServers } from '../db/tables/workspace-servers.ts';
import { workspaces } from '../db/tables/workspaces.ts';
import { TOOLS_DEFAULTS, type ToolsSettings } from '../defaults.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { ServerIsolation, ServerKind } from '../servers/vocabulary.ts';
import { ToolMode } from '../workspaces/vocabulary.ts';
import { type ActivityLog, createActivityLog } from './activity-log.ts';
import { mergeInstructions } from './instructions.ts';
import { hasOverrides, linkKey, withOverrides } from './link-overrides.ts';
import { loaderOffer } from './loader-offer.ts';
import { type NamedServer, namespaced, namespaceResultLinks, routeName } from './namespace.ts';
import { type WorkspacePrompts, workspacePrompts } from './prompts-resources.ts';
import { recordOffer, recordTrials } from './recorded-calls.ts';
import { CHILD_ENV, CLIENT_NAME, exactEnvTransport, poolRowOf, UnreachableServerError } from './server-rows.ts';
import { createServerRuntimes, type ServerRuntimes } from './server-runtime.ts';
import { createServerSignals, type ServerSignals } from './server-signals.ts';
import { createServerTrials, type ServerTrials } from './server-trials.ts';
import {
  CLOSE_SESSION_TOOL,
  clashesWithSessions,
  createHandleLedger,
  handleKey,
  OPEN_SESSION_TOOL,
  SESSION_HANDLE_ARG,
  serverOfKey,
  sessionInstructions,
  sessionResult,
  takeHandle,
  withSessionTools,
} from './session-handles.ts';

/** What a client declared it takes, as the server instance serving its request read it. */
export type ClientCapabilities = ReturnType<McpServer['server']['getClientCapabilities']>;

/** A server the app serves itself, in-process, never dialled: the built-in `agents` server. */
export interface InProcessServer {
  /** Its tools, by the names it gives them. */
  tools: readonly Tool[];
  /** What a workspace's merged instructions say of it, under its name. */
  instructions: string;
  /** The protocol extensions its tools need, declared by the door of a workspace that has it on. */
  extensions: readonly McpExtension[];
  /**
   * Calls one of its tools. A refusal or a failure is a result with `isError`.
   *
   * @returns The tool's result.
   */
  call(
    name: string,
    args: unknown,
    signal: AbortSignal,
    client: ClientCapabilities | undefined,
  ): Promise<CallToolResult>;
}

/** What a workspace's tools are read from. */
export interface WorkspaceToolsDeps {
  db: DB;
  box: SecretBox;
  /** The built-in server. Left out (in tests), a workspace that has it on is offered nothing of it. */
  builtin?: InProcessServer;
}

/**
 * Every workspace's MCP offer, over one pool of connections to the servers, shared between requests. A command's child
 * is stopped once it has gone unused for a while, and started again by the next request that needs it. A server
 * isolated by handle also gets an instance per session handle, opened and closed by the client (`session-handles.ts`).
 * A workspace whose link to a server overrides its config gets an instance of its own (`link-overrides.ts`).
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
   * @returns What the workspace offers that request, every call it sends a server recorded in that server's activity.
   */
  open(workspaceId: string): Promise<WorkspaceOffer>;
  /**
   * Starts every server kept warm that is on and linked to a workspace, each instance its links use, so no request
   * waits on its start. A server isolated by handle is skipped: its clients each open their own. One that fails stays
   * down until a request tries it again.
   *
   * @returns How many instances are running once it is done.
   */
  warm(): Promise<number>;
  /** Each server's runtime in the pool, its open session handles counted, and its restart. */
  runtimes: ServerRuntimes;
  /** Lists and tries a server's tools, resources and prompts on the pool, as a server's page does. Tries are recorded. */
  trials: ServerTrials;
  /** Each server's newest calls through the door and its tries, kept in memory. */
  activity: ActivityLog;
  /** What the servers say unasked, and the resource subscriptions and log levels held on them. */
  signals: ServerSignals;
  /** Closes every server's connection and child, and every session handle. Called once, on shutdown. */
  close(): Promise<void>;
}

/** What a workspace offers one request: its own servers' tools, prompts and resources, and nothing else. */
export interface WorkspaceOffer extends WorkspacePrompts {
  /** The workspace. */
  workspaceId: string;
  /** The workspace's servers that are connected, by id and name. */
  servers: readonly NamedServer[];
  /**
   * `tools` always; `prompts`, `resources`, `completions` and `logging` only when one of the workspace's connected
   * servers declared them, and `resources.subscribe` only when one of them takes subscriptions. Every list says it
   * changes.
   */
  capabilities: ServerCapabilities;
  /**
   * The instructions of the workspace's connected servers, merged: a `## <server>` section for each that gave some.
   * Undefined when none did.
   */
  instructions: string | undefined;
  /** The protocol extensions the workspace's door declares: the built-in server's when it is on, else none. */
  extensions: readonly McpExtension[];
  /**
   * The workspace's tools: its servers' as `<server>__<tool>`, the built-in server's among them when it is on. A
   * server isolated by handle adds `<server>__open_session` and `<server>__close_session`, and each of its tools
   * takes `session_handle`.
   */
  listTools(): Tool[];
  /**
   * Calls one of the workspace's tools. A failure is answered as a result with `isError`, never thrown. The URIs the
   * result links to or embeds come back as `<server>__<uri>`. A tool of a server isolated by handle runs on the
   * instance of the handle it names, which must have been opened through this workspace. A question its server asks
   * goes to `onElicit` when the pool can tell it came from this call, and is declined otherwise. The built-in server
   * reads the calling `client`'s capabilities, to answer a client that takes MCP tasks with one.
   */
  callTool(
    name: string,
    args: unknown,
    signal: AbortSignal,
    onElicit?: ElicitHandler,
    client?: ClientCapabilities,
  ): Promise<CallToolResult>;
}

/** What a try's own instance is named by, in its pool key, so a log can tell it from a session handle's. */
const TRIAL_PREFIX = 'try_';
/** Random bytes in a try's name: only enough that two tries at once never share an instance. */
const TRIAL_BYTES = 9;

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
 * Tells one dialled row from another, so a handle opened on a server's row is closed once the row changes.
 *
 * @param config - The row, or undefined for a server that is gone or no longer isolated.
 * @returns A string that changes whenever the row does, or undefined for no row.
 */
function fingerprintOf(config: McpServerConfig | undefined): string | undefined {
  return config === undefined ? undefined : JSON.stringify(config);
}

/** What a tool call tells the pool besides its tool: its signal, and who answers its server's questions. */
type Asking = Pick<CallOptions, 'signal' | 'onElicit' | 'pauseTimeoutOnElicit' | 'elicitTimeoutMs'>;

/**
 * Builds the workspace's tools over a pool of the servers.
 *
 * @param deps - The database, and the box the servers' secrets are sealed with.
 * @param overrides - Tools settings to use instead of the defaults, such as a short idle time in a test.
 * @returns The workspace tools.
 */
export function createWorkspaceTools(
  { db, box, builtin }: WorkspaceToolsDeps,
  overrides: Partial<ToolsSettings> = {},
): WorkspaceTools {
  const settings = { ...TOOLS_DEFAULTS, ...overrides };
  const { connectTimeoutMs, callTimeoutMs, commandIdleMs, handleIdleMs, runtimeErrorChars, questionWaitMs } = settings;
  // The call's clock stops while a question waits: a person answering is not the tool being slow.
  const askingOf = (signal: AbortSignal, onElicit: ElicitHandler | undefined): Asking =>
    onElicit === undefined
      ? { signal }
      : { signal, onElicit, pauseTimeoutOnElicit: true, elicitTimeoutMs: questionWaitMs };
  /** Each isolated server's row as last read, as its handles' instances are dialled from it. */
  let isolatedRows = new Map<string, McpServerConfig>();
  /** The instances tries opened of servers isolated by handle: each pool key, with its server and the try's name. */
  const trialInstances = new Map<string, { serverId: string; name: string }>();
  // An expired handle's instance is closed by the next reconcile, which no longer loads it.
  const handles = createHandleLedger(settings, () => {
    pool.sync().catch((error: unknown) => console.error('[tools] closing an expired session failed:', error));
  });

  /**
   * Turns a server row into the row to dial, leaving out one that can't be opened, so the rest still work.
   *
   * @param server - The server, its link's overrides applied where it has some.
   * @returns The row, or none.
   */
  const dialled = (server: Server): McpServerConfig[] => {
    try {
      return [poolRowOf(server, box)];
    } catch (error) {
      if (error instanceof UnreachableServerError) {
        console.error(`[tools] left out ${error.message}`);
        return [];
      }
      throw error;
    }
  };

  /**
   * Reads every server as a row to dial, a row for each workspace link that overrides its server (the server's row
   * with the overrides applied, under the link's key), and a row for each open session handle: its instance's, under
   * the handle's key. A row that can't be opened is left out. A handle whose row changed, went or is no longer
   * isolated is closed.
   *
   * @returns The rows.
   */
  const load = async (): Promise<McpServerConfig[]> => {
    // The built-in server is served in-process, never dialled.
    const rows = (await db.select().from(servers)).filter(({ kind }) => kind !== ServerKind.Builtin);
    const links = await db.select().from(workspaceServers);
    const serverOf = new Map(rows.map((server) => [server.id, server]));
    const linked = links.filter(hasOverrides).flatMap(({ workspaceId, serverId, ...overrides }) => {
      const server = serverOf.get(serverId);
      if (server === undefined) {
        return [];
      }
      // A slug of its own, since the pool gives a namespace to one row: the door names its tools by the server's name.
      return dialled(withOverrides(server, overrides)).map((config) => ({
        ...config,
        id: linkKey(serverId, workspaceId),
        slug: `${server.name}-w-${workspaceId}`,
        label: `${config.label} (workspace)`,
      }));
    });
    const configs = [...rows.flatMap(dialled), ...linked];
    const isolatedIds = new Set(
      configs
        .filter(({ id }) => serverOf.get(serverOfKey(id))?.isolation === ServerIsolation.Handle)
        .map(({ id }) => id),
    );
    isolatedRows = new Map(configs.filter(({ id }) => isolatedIds.has(id)).map((config) => [config.id, config]));
    handles.keepCurrent((serverId) => fingerprintOf(isolatedRows.get(serverId)));
    const sessions = handles.list().flatMap(({ serverId, handle, key }): McpServerConfig[] => {
      const config = isolatedRows.get(serverId);
      // A handle's instance lives as long as its handle, so the pool's idle clock never stops it (0 is "never").
      return config === undefined
        ? []
        : [{ ...config, id: key, slug: `session-${handle}`, label: `${config.label} (session)`, idleTimeoutMs: 0 }];
    });
    const tries = [...trialInstances].flatMap(([key, { serverId, name }]): McpServerConfig[] => {
      const config = isolatedRows.get(serverId);
      return config === undefined
        ? []
        : [{ ...config, id: key, slug: `trial-${name}`, label: `${config.label} (try)`, idleTimeoutMs: 0 }];
    });
    return [...configs, ...sessions, ...tries];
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
    // Declared on every connection, which callers share: a question is put only to a call's client that declared it
    // too, and declined for the rest (`questions.ts`).
    elicitation: true,
    log: {
      info: (message) => console.log(`[tools] ${message}`),
      error: (message) => console.error(`[tools] ${message}`),
    },
  });

  const runtimes = createServerRuntimes(pool, runtimeErrorChars, {
    countOn: (serverId) => handles.countOn(serverId),
    // The handles' instances are closed by the reconcile, which no longer loads them; the links' own instances stay
    // loaded, so they are stopped.
    closeServer: async (serverId) => {
      handles.closeServer(serverId);
      await pool.sync();
      const linkInstances = pool.state().filter(({ id }) => id !== serverId && serverOfKey(id) === serverId);
      await Promise.all(linkInstances.map(({ id }) => pool.stop(id)));
    },
  });

  const signals = createServerSignals(pool);

  const activity = createActivityLog(settings);

  const ownTrials = createServerTrials({
    pool,
    callTimeoutMs,
    withOwnInstance: async (serverId, run) => {
      const name = `${TRIAL_PREFIX}${randomBytes(TRIAL_BYTES).toString('base64url')}`;
      const key = handleKey(serverId, name);
      trialInstances.set(key, { serverId, name });
      try {
        await pool.sync();
        return await run(key);
      } finally {
        trialInstances.delete(key);
        await pool.sync();
      }
    },
  });
  const trials = recordTrials(ownTrials, activity);

  /**
   * Readies the workspace's servers that are on. One that fails to connect stays in the answer, and offers nothing
   * until it connects.
   *
   * @param workspaceId - The workspace.
   * @returns The workspace's dialled servers, each by the pool key of the instance it uses (the server's id, or its
   * link's own key when the link overrides it) and the server's name, the keys of those isolated by handle, and the
   * built-in server when the workspace has it on.
   */
  const readyServers = async (
    workspaceId: string,
  ): Promise<{ servers: NamedServer[]; isolated: Set<string>; agents: NamedServer | undefined }> => {
    await pool.sync();
    const linked = await db
      .select({
        serverId: workspaceServers.serverId,
        name: servers.name,
        kind: servers.kind,
        isolation: servers.isolation,
        envSealed: workspaceServers.envSealed,
        headersSealed: workspaceServers.headersSealed,
        args: workspaceServers.args,
        url: workspaceServers.url,
      })
      .from(workspaceServers)
      .innerJoin(servers, eq(servers.id, workspaceServers.serverId))
      // A server turned off is left out of every workspace, as if it were not linked, overrides or not.
      .where(and(eq(workspaceServers.workspaceId, workspaceId), eq(servers.enabled, true)));
    const builtinRow = linked.find(({ kind }) => kind === ServerKind.Builtin);
    const agents =
      builtinRow === undefined || builtin === undefined
        ? undefined
        : { id: builtinRow.serverId, name: builtinRow.name };
    const used = linked
      .filter(({ kind }) => kind !== ServerKind.Builtin)
      .map((row) => ({
        key: hasOverrides(row) ? linkKey(row.serverId, workspaceId) : row.serverId,
        name: row.name,
        isIsolated: row.isolation === ServerIsolation.Handle,
      }));
    const nameOf = new Map(used.map(({ key, name }) => [key, name]));
    await Promise.all(used.map(({ key }) => pool.use(key, async () => undefined).catch(() => undefined)));
    const ready = pool.state().flatMap(({ id }) => {
      const name = nameOf.get(id);
      return name === undefined ? [] : [{ id, name }];
    });
    const isolated = new Set(used.filter(({ isIsolated }) => isIsolated).map(({ key }) => key));
    return { servers: ready, isolated, agents };
  };

  /**
   * Starts the servers kept warm; see {@link WorkspaceTools.warm}.
   *
   * @returns How many of their instances are running.
   */
  const warm = async (): Promise<number> => {
    await pool.sync();
    const links = await db
      .select({
        serverId: workspaceServers.serverId,
        workspaceId: workspaceServers.workspaceId,
        envSealed: workspaceServers.envSealed,
        headersSealed: workspaceServers.headersSealed,
        args: workspaceServers.args,
        url: workspaceServers.url,
      })
      .from(workspaceServers)
      .innerJoin(servers, eq(servers.id, workspaceServers.serverId))
      .where(
        and(
          eq(servers.keepWarm, true),
          eq(servers.enabled, true),
          ne(servers.kind, ServerKind.Builtin),
          eq(servers.isolation, ServerIsolation.None),
        ),
      );
    const keys = [
      ...new Set(links.map((link) => (hasOverrides(link) ? linkKey(link.serverId, link.workspaceId) : link.serverId))),
    ];
    const started = await Promise.all(
      keys.map((key) =>
        pool
          .use(key, async () => true)
          .catch((error: unknown) => {
            console.error(`[tools] could not warm ${key}:`, error instanceof Error ? error.message : error);
            return false;
          }),
      ),
    );
    return started.filter(Boolean).length;
  };

  // A server turned to keep warm, or linked while it is, starts at once rather than on its first request.
  signals.listen((signal) => {
    if (signal.kind === 'rows-changed') {
      warm().catch((error: unknown) => console.error('[tools] warming servers failed:', error));
    }
  });

  /**
   * Finds one of the workspace's tools by the name the door offers it under: `<server>__<tool>`, qualified as the
   * pool qualifies a server's own. A link's own instance has a slug of its own, so its tools are found by their names.
   *
   * @param name - The name the client sent.
   * @param servers - The workspace's servers.
   * @returns The tool as the pool describes it, or undefined when none of the servers offers it.
   */
  const describeOffered = (name: string, servers: readonly NamedServer[]): ToolInfo | undefined => {
    const shared = pool.describe(name, { servers: servers.map(({ id }) => id) });
    if (shared !== undefined) {
      return shared;
    }
    for (const server of servers) {
      const own = pool
        .state()
        .find(({ id }) => id === server.id)
        ?.tools.find((tool) => qualify(server.name, tool.name) === name);
      if (own !== undefined) {
        return pool.describe(own.qualified, { servers: [server.id] });
      }
    }
    return undefined;
  };

  /**
   * Merges the instructions of the servers that are connected.
   *
   * @param servers - The workspace's servers.
   * @param isolated - The ids of those isolated by handle, whose section says how to open a session.
   * @param agents - The built-in server, when the workspace has it on.
   * @returns The merged instructions, or undefined when none of them gave any.
   */
  const instructionsOf = (
    servers: readonly NamedServer[],
    isolated: ReadonlySet<string>,
    agents: NamedServer | undefined,
  ): string | undefined => {
    const nameOf = new Map(servers.map(({ id, name }) => [id, name]));
    const builtinSection =
      agents === undefined || builtin === undefined
        ? []
        : [{ server: agents.name, instructions: builtin.instructions }];
    return mergeInstructions([
      ...builtinSection,
      ...pool.state().flatMap(({ id, status, instructions }) => {
        const server = nameOf.get(id);
        if (server === undefined || status !== 'ready') {
          return [];
        }
        const own = instructions === undefined ? [] : [instructions];
        const session = isolated.has(id) ? [sessionInstructions(handleIdleMs)] : [];
        const said = [...own, ...session];
        return said.length === 0 ? [] : [{ server, instructions: said.join('\n\n') }];
      }),
    ]);
  };

  /**
   * Lists the built-in server's tools as the door offers them.
   *
   * @param agents - The built-in server, when the workspace has it on.
   * @returns Its tools as `<server>__<tool>`, or none.
   */
  const builtinToolsOf = (agents: NamedServer | undefined): Tool[] =>
    agents === undefined || builtin === undefined
      ? []
      : builtin.tools.map((tool) => ({ ...tool, name: namespaced(agents.name, tool.name) }));

  /**
   * Lists the tools of some servers as the door offers them.
   *
   * @param servers - The servers.
   * @param isolated - The ids of those isolated by handle.
   * @returns Their tools.
   */
  const toolsOf = (servers: readonly NamedServer[], isolated: ReadonlySet<string>): Tool[] => {
    const scope = servers.map(({ id }) => id);
    const nameOf = new Map(servers.map(({ id, name }) => [id, name]));
    return pool.state().flatMap(({ id, tools }) => {
      const name = nameOf.get(id);
      if (name === undefined) {
        return [];
      }
      const isIsolated = isolated.has(id);
      const offered = tools.flatMap(({ qualified }) => {
        const info = pool.describe(qualified, { servers: scope });
        if (info === undefined) {
          return [];
        }
        if (isIsolated && clashesWithSessions(info.name, info.inputSchema)) {
          console.error(`[tools] ${name}: left out ${info.name}, which clashes with its session tools`);
          return [];
        }
        const tool: Tool = {
          name: qualify(name, info.name),
          description: info.description,
          inputSchema: { ...info.inputSchema, type: 'object' },
          ...(info.title === undefined ? {} : { title: info.title }),
          ...(info.annotations === undefined ? {} : { annotations: info.annotations }),
          ...(info.outputSchema === undefined ? {} : { outputSchema: info.outputSchema }),
        };
        return [tool];
      });
      return isIsolated ? withSessionTools((tool) => namespaced(name, tool), offered, handleIdleMs) : offered;
    });
  };

  /**
   * Answers `open_session` or `close_session` on a server isolated by handle.
   *
   * @param workspaceId - The workspace the call came through, which the handle belongs to.
   * @param server - The server.
   * @param tool - Which of the two.
   * @param args - The call's arguments.
   * @returns The new handle, or that it closed. A refusal is a result with `isError`.
   */
  const sessionCall = async (
    workspaceId: string,
    server: NamedServer,
    tool: string,
    args: unknown,
  ): Promise<CallToolResult> => {
    if (tool === OPEN_SESSION_TOOL) {
      const fingerprint = fingerprintOf(isolatedRows.get(server.id));
      if (fingerprint === undefined) {
        return sessionResult(`${server.name} can't be reached, so no session can be opened on it.`, true);
      }
      const opened = handles.open(workspaceId, server.id, fingerprint);
      try {
        await pool.sync();
        await pool.use(opened.key, async () => undefined);
      } catch (error) {
        handles.discard(opened.handle);
        await pool.sync();
        throw error;
      }
      return {
        ...sessionResult(`Opened session ${opened.handle}.`),
        structuredContent: { [SESSION_HANDLE_ARG]: opened.handle },
      };
    }
    const { handle } = takeHandle(args);
    if (handle === undefined) {
      return sessionResult(`Pass the ${SESSION_HANDLE_ARG} to close.`, true);
    }
    handles.close(workspaceId, server.id, handle);
    await pool.sync();
    return sessionResult(`Closed session ${handle}.`);
  };

  /**
   * Runs a tool of a server isolated by handle on the instance of the handle the call names.
   *
   * @param workspaceId - The workspace the call came through.
   * @param server - The server.
   * @param tool - The tool's name as the server gave it.
   * @param args - The call's arguments, the handle among them.
   * @param asking - The call's signal, and who answers its server's questions.
   * @returns The server's result.
   */
  const handleCall = async (
    workspaceId: string,
    server: NamedServer,
    tool: string,
    args: unknown,
    asking: Asking,
  ): Promise<CallToolResult> => {
    const { handle, rest } = takeHandle(args);
    if (handle === undefined) {
      return sessionResult(
        `Pass ${SESSION_HANDLE_ARG}: call ${namespaced(server.name, OPEN_SESSION_TOOL)} for one, then pass it on ` +
          'every call.',
        true,
      );
    }
    const { key } = handles.resolve(workspaceId, server.id, handle);
    // Through `call`, so the pool counts it as the server's runtime reads it, under the name the instance gives it.
    await pool.use(key, async () => undefined);
    const qualified = pool
      .state()
      .find(({ id }) => id === key)
      ?.tools.find(({ name }) => name === tool)?.qualified;
    if (qualified === undefined) {
      return sessionResult(`${server.name} has no tool ${tool} in this session.`, true);
    }
    const result = await pool.call(qualified, rest, { servers: [key], raw: true, ...asking });
    return namespaceResultLinks(server.name, result);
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
      const [{ servers, isolated, agents }, [workspace]] = await Promise.all([
        readyServers(workspaceId),
        db
          .select({ slug: workspaces.slug, toolMode: workspaces.toolMode })
          .from(workspaces)
          .where(eq(workspaces.id, workspaceId)),
      ]);
      const scope = servers.map(({ id }) => id);
      const isolatedServers = servers.filter(({ id }) => isolated.has(id));
      const declaring = (capability: 'prompts' | 'resources' | 'completions' | 'logging') =>
        serversWith(pool.state(), capability).filter(({ id }) => scope.includes(id));
      const declare = (capability: 'completions' | 'logging') =>
        declaring(capability).length > 0 ? { [capability]: {} } : {};
      const takesSubscriptions = declaring('resources').some(({ capabilities }) => capabilities?.resources?.subscribe);
      const listChanged = { listChanged: true };
      const offer: WorkspaceOffer = {
        workspaceId,
        servers,
        ...workspacePrompts(pool, servers),
        capabilities: {
          tools: listChanged,
          ...(declaring('prompts').length > 0 ? { prompts: listChanged } : {}),
          ...(declaring('resources').length > 0
            ? { resources: { ...listChanged, ...(takesSubscriptions ? { subscribe: true } : {}) } }
            : {}),
          ...declare('completions'),
          ...declare('logging'),
        },
        instructions: instructionsOf(servers, isolated, agents),
        extensions: agents === undefined || builtin === undefined ? [] : builtin.extensions,
        listTools: () => [...builtinToolsOf(agents), ...toolsOf(servers, isolated)],
        callTool: async (name, args, signal, onElicit, client) => {
          const asking = askingOf(signal, onElicit);
          try {
            // Routed among every server, so a longer name that starts like the built-in server's still wins.
            const routed = agents === undefined ? undefined : routeName(name, [agents, ...servers]);
            if (builtin !== undefined && routed !== undefined && routed.server.id === agents?.id) {
              runtimes.countCall(routed.server.id);
              return await builtin.call(routed.name, args, signal, client);
            }
            const session = routeName(name, isolatedServers);
            const isSessionTool = session?.name === OPEN_SESSION_TOOL || session?.name === CLOSE_SESSION_TOOL;
            if (session !== undefined && isSessionTool) {
              return await sessionCall(workspaceId, session.server, session.name, args);
            }
            const info = describeOffered(name, servers);
            const isolatedOwner = isolatedServers.find(({ id }) => id === info?.serverId);
            if (info !== undefined && isolatedOwner !== undefined) {
              return await handleCall(workspaceId, isolatedOwner, info.name, args, asking);
            }
            const result = await pool.call(info?.qualified ?? name, args, { servers: scope, raw: true, ...asking });
            const owner = servers.find(({ id }) => id === info?.serverId);
            return owner === undefined ? result : namespaceResultLinks(owner.name, result);
          } catch (error) {
            return failedResult(error);
          }
        },
      };
      const recorded = recordOffer(offer, activity, workspace?.slug ?? workspaceId);
      // Wraps the recorded offer, so the calls `call_tool` makes are recorded as the tools they call.
      return workspace?.toolMode === ToolMode.Loader ? loaderOffer(recorded) : recorded;
    },

    warm,

    runtimes,

    trials,

    activity,
    signals,

    close: () => {
      handles.clear();
      return pool.shutdown();
    },
  };
}
