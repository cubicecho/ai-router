import {
  createMcpHttpHandler,
  createMcpServer,
  currentNodeRequest,
  type HostRequestContext,
  type McpHostHandler,
  type McpServer,
  type McpServerFactory,
  ProtocolEra,
  SdkError,
  SdkErrorCode,
} from '@cubicecho/mcp-host';
import { HttpStatus } from '@cubicecho/server-kit/http';
import express, { type Request, type Response, Router } from 'express';
import { version } from '../config.ts';
import type { DB } from '../db/client.ts';
import { TOOLS_DEFAULTS, type ToolsSettings } from '../defaults.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import type { ActivityLog } from './activity-log.ts';
import { createNotificationRelay } from './notifications.ts';
import { askOnSession, asksForms, createQuestionRelay } from './questions.ts';
import { CLIENT_NAME } from './server-rows.ts';
import type { ServerRuntimes } from './server-runtime.ts';
import type { ServerSignals } from './server-signals.ts';
import type { ServerTrials } from './server-trials.ts';
import { createWorkspaceTools, type InProcessServer, type WorkspaceOffer } from './workspace-tools.ts';

/** Where the tools door is mounted; `:workspace` is the workspace's slug. */
export const TOOLS_PATH = '/mcp/w/:workspace';

/** The JSON-RPC code of a refusal that is no method's error, as MCP's HTTP transports answer it. */
const JSON_RPC_SERVER_ERROR = -32_000;
/** The header a 2025-era client names its session in. */
const SESSION_HEADER = 'mcp-session-id';

/** What the tools door is built from. */
export interface ToolsDoorDeps {
  db: DB;
  box: SecretBox;
  /** The built-in `agents` server, served in-process. Left out (in tests), a workspace that has it on gets none of it. */
  builtin?: InProcessServer;
}

/** The `/mcp/w/<workspace>` router, its servers' runtimes and trials, and how to close what it keeps open. */
export type ToolsDoor = Router & {
  /** Each server's runtime in the door's pool, and its restart: what `Server.runtime` and `restartServer` read. */
  runtimes: ServerRuntimes;
  /** Lists and tries a server's tools, resources and prompts on the door's pool: what a server's page reads. */
  trials: ServerTrials;
  /** Each server's newest calls through the door and its tries: what `Server.activity` reads. */
  activity: ActivityLog;
  /** What the servers say unasked; `rowsChanged` is what a write to the servers or their links calls. */
  signals: ServerSignals;
  /** Starts every server kept warm, so no request waits on its start: called at boot. */
  warm: () => Promise<number>;
  /** Ends open MCP exchanges, then closes every server's connection and child. Called once, on shutdown. */
  close: () => Promise<void>;
};

/**
 * Builds a workspace's MCP door: one Streamable HTTP endpoint serving both protocol eras, whose tools, prompts and
 * resources are the workspace's servers', each as `<server>__<tool>`, `<server>__<prompt>` and `<server>__<uri>`. A
 * call, get, read or completion goes to the server whose name is in front. Prompts, resources and completions are
 * declared only when one of the workspace's servers declared them. Its instructions are the connected servers' own, a `## <server>` section
 * each. The built-in `agents` server, when the workspace has it on, is served in-process: its tools are called
 * directly, never dialled, and the door declares MCP's Tasks extension (`io.modelcontextprotocol/tasks`), so a client
 * that declared it gets a task handle from `agents__run_agent` and follows it with `tasks/*`. A server isolated by
 * handle gives each client an instance of its own through `<server>__open_session` (`session-handles.ts`).
 *
 * A 2025-era client is served in a session, bound to the workspace it opened it through. A question a server asks in
 * the middle of a call goes to the client whose call caused it: on that call's stream for a 2025-era client, as
 * `input_required` for a 2026-07-28 one (`questions.ts`). A client that didn't declare form elicitation has its
 * server's questions declined.
 *
 * Each workspace has a handler of its own, so its clients hear its servers' list changes, log lines and resource
 * updates, and a list change when its servers change, and no other workspace's (`notifications.ts`).
 *
 * @param deps - The database and the secret box.
 * @param overrides - Tools settings to use instead of the defaults, such as a short question wait in a test.
 * @returns The router, mounted at {@link TOOLS_PATH}, with its servers' runtimes and `close` for shutdown.
 */
export function createToolsDoor(
  { db, box, builtin }: ToolsDoorDeps,
  overrides: Partial<ToolsSettings> = {},
): ToolsDoor {
  const { questionWaitMs } = { ...TOOLS_DEFAULTS, ...overrides };
  const workspaceTools = createWorkspaceTools(builtin === undefined ? { db, box } : { db, box, builtin }, overrides);
  const questions = createQuestionRelay(questionWaitMs);
  /** What the route readied for a request, read back by the server built for it. */
  const offerOf = new WeakMap<object, WorkspaceOffer>();
  /**
   * A server factory per merged instructions and extensions: an instance's instructions and extensions are fixed when
   * it is built.
   */
  const factories = new Map<string, McpServerFactory>();

  /**
   * Fills an instance with what the request's workspace offers. A 2025-era session's instance is filled once, from the
   * request that opened it, and each later request is answered from the offer the route readied for that request.
   *
   * @param mcp - The instance.
   * @param request - The request it serves.
   */
  const register = (mcp: McpServer, request: HostRequestContext): void => {
    const opened = request.nodeRequest === undefined ? undefined : offerOf.get(request.nodeRequest);
    if (opened === undefined) {
      return;
    }
    const server = mcp.server;
    const isLegacy = request.era === ProtocolEra.Legacy;
    const offer = (): WorkspaceOffer => {
      const serving = currentNodeRequest();
      return (serving === undefined ? undefined : offerOf.get(serving)) ?? opened;
    };
    server.registerCapabilities(opened.capabilities);
    server.setRequestHandler('tools/list', () => ({ tools: offer().listTools() }));
    server.setRequestHandler('tools/call', (call, ctx) => {
      const { name, arguments: args } = call.params;
      const serving = offer();
      const client = server.getClientCapabilities();
      const canAsk = asksForms(client);
      if (isLegacy) {
        const onElicit = canAsk
          ? askOnSession((question, signal) => ctx.mcpReq.elicitInput(question, { signal, timeout: questionWaitMs }))
          : undefined;
        return serving.callTool(name, args, ctx.mcpReq.signal, onElicit, client);
      }
      // Raw, as the door sets no `requestState` hook: `questions.ts` looks it up, so a forged one finds nothing.
      const requestState = ctx.mcpReq.requestState();
      const round = {
        signal: ctx.mcpReq.signal,
        canAsk,
        requestState: typeof requestState === 'string' ? requestState : undefined,
        inputResponses: ctx.mcpReq.inputResponses,
      };
      return questions.call(serving.workspaceId, name, round, (onElicit, signal) =>
        serving.callTool(name, args, signal, onElicit, client),
      );
    });
    if (opened.capabilities.prompts !== undefined) {
      server.setRequestHandler('prompts/list', async () => ({ prompts: await offer().listPrompts() }));
      server.setRequestHandler('prompts/get', (get, ctx) =>
        offer().getPrompt(get.params.name, get.params.arguments, ctx.mcpReq.signal),
      );
    }
    if (opened.capabilities.resources !== undefined) {
      server.setRequestHandler('resources/list', async () => ({ resources: await offer().listResources() }));
      server.setRequestHandler('resources/templates/list', async () => ({
        resourceTemplates: await offer().listResourceTemplates(),
      }));
      server.setRequestHandler('resources/read', (read, ctx) =>
        offer().readResource(read.params.uri, ctx.mcpReq.signal),
      );
    }
    if (opened.capabilities.completions !== undefined) {
      server.setRequestHandler('completion/complete', (complete, ctx) =>
        offer().complete(complete.params, ctx.mcpReq.signal),
      );
    }
    if (request.session !== undefined) {
      notifications.serveSession(mcp, request.session.id, offer);
    }
  };

  /**
   * Finds the factory of servers that tell clients an offer's instructions and declare its extensions, building it the
   * first time.
   *
   * @param offer - The workspace's offer.
   * @returns The factory.
   */
  const factoryFor = ({ instructions, extensions }: WorkspaceOffer): McpServerFactory => {
    const key = JSON.stringify([instructions ?? null, extensions.map(({ id }) => id)]);
    const kept = factories.get(key);
    if (kept !== undefined) {
      return kept;
    }
    if (factories.size >= TOOLS_DEFAULTS.maxInstructionVariants) {
      const [oldest] = factories.keys();
      factories.delete(oldest);
    }
    const factory = createMcpServer({
      name: CLIENT_NAME,
      version: version(),
      capabilities: { tools: {} },
      ...(instructions === undefined ? {} : { instructions }),
      extensions: [...extensions],
      register,
    });
    factories.set(key, factory);
    return factory;
  };

  /** The factory the route chose for a request. */
  const chosen = new WeakMap<object, McpServerFactory>();
  /**
   * Builds a workspace's handler.
   *
   * @returns A handler whose factory is the one the route chose for the request.
   */
  const buildHandler = (): McpHostHandler =>
    createMcpHttpHandler(
      (context) => {
        const request = currentNodeRequest();
        const factory = request === undefined ? undefined : chosen.get(request);
        if (factory === undefined) {
          throw new Error('An /mcp/w request reached the handler without its workspace.');
        }
        return factory(context);
      },
      // In a session a 2025-era client can be asked a server's question, and its cancel reaches the call it stops.
      { maxRequestBodyBytes: TOOLS_DEFAULTS.maxRequestBodyBytes, legacy: 'sessions' },
      (error) => {
        // A list change a session's instance didn't declare that list for: it opened before the list was offered.
        const isUndeclared = error instanceof SdkError && error.code === SdkErrorCode.CapabilityNotSupported;
        if (!isUndeclared) {
          console.error('[tools] /mcp/w failed:', error);
        }
      },
    );
  const notifications = createNotificationRelay({ db, signals: workspaceTools.signals, buildHandler });

  const router = Router({ mergeParams: true });
  router.all(
    '/',
    express.json({ limit: TOOLS_DEFAULTS.maxRequestBodyBytes }),
    async (request: Request<{ workspace: string }>, response: Response) => {
      const slug = request.params.workspace;
      const id = await workspaceTools.workspaceId(slug);
      if (id === null) {
        response.status(HttpStatus.NotFound).json({
          jsonrpc: '2.0',
          error: { code: JSON_RPC_SERVER_ERROR, message: `No workspace is called ${slug}.` },
          id: null,
        });
        return;
      }
      const session = request.header(SESSION_HEADER);
      const sessionWorkspace = session === undefined ? undefined : notifications.workspaceOf(session);
      if (sessionWorkspace !== undefined && sessionWorkspace !== id) {
        // As an unknown session is answered, so a client of another workspace learns nothing of it.
        response.status(HttpStatus.NotFound).json({
          jsonrpc: '2.0',
          error: { code: JSON_RPC_SERVER_ERROR, message: 'Session not found.' },
          id: null,
        });
        return;
      }
      const offer = await workspaceTools.open(id);
      offerOf.set(request, offer);
      chosen.set(request, factoryFor(offer));
      notifications.saw(offer);
      await notifications.holdListen(request.body, offer, (release) => {
        if (response.destroyed) {
          release();
          return;
        }
        response.once('close', release);
      });
      await notifications.handlerFor(id)(request, response);
    },
  );

  return Object.assign(router, {
    runtimes: workspaceTools.runtimes,
    trials: workspaceTools.trials,
    activity: workspaceTools.activity,
    signals: workspaceTools.signals,
    warm: workspaceTools.warm,
    close: async () => {
      questions.close();
      await notifications.close();
      await workspaceTools.close();
    },
  });
}
