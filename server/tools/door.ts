import {
  createMcpHttpHandler,
  createMcpServer,
  currentNodeRequest,
  type HostRequestContext,
  type McpServer,
  type McpServerFactory,
} from '@cubicecho/mcp-host';
import { HttpStatus } from '@cubicecho/server-kit/http';
import express, { type Request, type Response, Router } from 'express';
import { version } from '../config.ts';
import type { DB } from '../db/client.ts';
import { TOOLS_DEFAULTS } from '../defaults.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { CLIENT_NAME } from './server-rows.ts';
import type { ServerRuntimes } from './server-runtime.ts';
import { createWorkspaceTools, type WorkspaceOffer } from './workspace-tools.ts';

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
}

/** The `/mcp/w/<workspace>` router, its servers' runtimes, and how to close what it keeps open. */
export type ToolsDoor = Router & {
  /** Each server's runtime in the door's pool, and its restart: what `Server.runtime` and `restartServer` read. */
  runtimes: ServerRuntimes;
  /** Ends open MCP exchanges, then closes every server's connection and child. Called once, on shutdown. */
  close: () => Promise<void>;
};

/**
 * Builds a workspace's MCP door: one Streamable HTTP endpoint serving both protocol eras, whose tools, prompts and
 * resources are the workspace's servers', each as `<server>__<tool>`, `<server>__<prompt>` and `<server>__<uri>`. A
 * call, get, read or completion goes to the server whose name is in front. Prompts, resources and completions are
 * declared only when one of the workspace's servers declared them. Its instructions are the connected servers' own, a `## <server>` section
 * each. A server isolated by handle gives each client an instance of its own through `<server>__open_session`
 * (`session-handles.ts`).
 *
 * A 2025-era client is served in a session, bound to the workspace it opened it through.
 *
 * @param deps - The database and the secret box.
 * @returns The router, mounted at {@link TOOLS_PATH}, with its servers' runtimes and `close` for shutdown.
 */
export function createToolsDoor({ db, box }: ToolsDoorDeps): ToolsDoor {
  const workspaceTools = createWorkspaceTools({ db, box });
  /** What the route readied for a request, read back by the server built for it. */
  const offerOf = new WeakMap<object, WorkspaceOffer>();
  /** The workspace each open 2025-era session was opened through. */
  const sessionWorkspaces = new Map<string, string>();
  /** A server factory per merged instructions: an instance's instructions are fixed when it is built. */
  const factories = new Map<string | undefined, McpServerFactory>();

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
    if (request.session !== undefined) {
      sessionWorkspaces.set(request.session.id, opened.workspaceId);
    }
    const server = mcp.server;
    const offer = (): WorkspaceOffer => {
      const serving = currentNodeRequest();
      return (serving === undefined ? undefined : offerOf.get(serving)) ?? opened;
    };
    server.registerCapabilities(opened.capabilities);
    server.setRequestHandler('tools/list', () => ({ tools: offer().listTools() }));
    server.setRequestHandler('tools/call', (call, ctx) =>
      offer().callTool(call.params.name, call.params.arguments, ctx.mcpReq.signal),
    );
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
  };

  /**
   * Finds the factory of servers that tell clients these instructions, building it the first time.
   *
   * @param instructions - The workspace's merged instructions.
   * @returns The factory.
   */
  const factoryFor = (instructions: string | undefined): McpServerFactory => {
    const kept = factories.get(instructions);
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
      register,
    });
    factories.set(instructions, factory);
    return factory;
  };

  /** The factory the route chose for a request. */
  const chosen = new WeakMap<object, McpServerFactory>();
  const mcp = createMcpHttpHandler(
    (context) => {
      const request = currentNodeRequest();
      const factory = request === undefined ? undefined : chosen.get(request);
      if (factory === undefined) {
        throw new Error('An /mcp/w request reached the handler without its workspace.');
      }
      return factory(context);
    },
    // In a session a 2025-era client's cancel reaches the call it stops, and it can be sent requests mid-call.
    { maxRequestBodyBytes: TOOLS_DEFAULTS.maxRequestBodyBytes, legacy: 'sessions' },
    (error) => console.error('[tools] /mcp/w failed:', error),
  );
  mcp.sessions.onClose((id) => sessionWorkspaces.delete(id));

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
      const sessionWorkspace = session === undefined ? undefined : sessionWorkspaces.get(session);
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
      chosen.set(request, factoryFor(offer.instructions));
      await mcp(request, response);
    },
  );

  return Object.assign(router, {
    runtimes: workspaceTools.runtimes,
    close: async () => {
      await mcp.close();
      await workspaceTools.close();
    },
  });
}
