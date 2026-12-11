import { createMcpHttpHandler, createMcpServer } from '@cubicecho/mcp-host';
import { HttpStatus } from '@cubicecho/server-kit/http';
import express, { type Request, type Response, Router } from 'express';
import { version } from '../config.ts';
import type { DB } from '../db/client.ts';
import { TOOLS_DEFAULTS } from '../defaults.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { CLIENT_NAME } from './server-rows.ts';
import { createWorkspaceTools } from './workspace-tools.ts';

/** Where the tools door is mounted; `:workspace` is the workspace's slug. */
export const TOOLS_PATH = '/mcp/w/:workspace';

/** The JSON-RPC code of a refusal that is no method's error, as MCP's HTTP transports answer it. */
const JSON_RPC_SERVER_ERROR = -32_000;

/** What the tools door is built from. */
export interface ToolsDoorDeps {
  db: DB;
  box: SecretBox;
}

/** The `/mcp/w/<workspace>` router, and how to close what it keeps open. */
export type ToolsDoor = Router & {
  /** Ends open MCP exchanges, then closes every server's connection and child. Called once, on shutdown. */
  close: () => Promise<void>;
};

/**
 * Builds a workspace's MCP door: one Streamable HTTP endpoint serving both protocol eras, whose tools, prompts and
 * resources are the workspace's servers', each as `<server>__<tool>`, `<server>__<prompt>` and `<server>__<uri>`. A
 * call, get or read goes to the server whose name is in front. Prompts and resources are declared only when one of
 * the workspace's servers declared them.
 *
 * @param deps - The database and the secret box.
 * @returns The router, mounted at {@link TOOLS_PATH}, with `close` for shutdown.
 */
export function createToolsDoor({ db, box }: ToolsDoorDeps): ToolsDoor {
  const workspaceTools = createWorkspaceTools({ db, box });
  /** The id of the workspace a request is for, as the router found it, read back by the server built for it. */
  const workspaceOf = new WeakMap<object, string>();

  const factory = createMcpServer({
    name: CLIENT_NAME,
    version: version(),
    capabilities: { tools: {} },
    register: async (mcp, request) => {
      const workspaceId = request.nodeRequest === undefined ? undefined : workspaceOf.get(request.nodeRequest);
      if (workspaceId === undefined) {
        return;
      }
      const offer = await workspaceTools.open(workspaceId);
      const server = mcp.server;
      server.registerCapabilities(offer.capabilities);
      server.setRequestHandler('tools/list', () => ({ tools: offer.listTools() }));
      server.setRequestHandler('tools/call', (call, ctx) =>
        offer.callTool(call.params.name, call.params.arguments, ctx.mcpReq.signal),
      );
      if (offer.capabilities.prompts !== undefined) {
        server.setRequestHandler('prompts/list', async () => ({ prompts: await offer.listPrompts() }));
        server.setRequestHandler('prompts/get', (get, ctx) =>
          offer.getPrompt(get.params.name, get.params.arguments, ctx.mcpReq.signal),
        );
      }
      if (offer.capabilities.resources !== undefined) {
        server.setRequestHandler('resources/list', async () => ({ resources: await offer.listResources() }));
        server.setRequestHandler('resources/templates/list', async () => ({
          resourceTemplates: await offer.listResourceTemplates(),
        }));
        server.setRequestHandler('resources/read', (read, ctx) =>
          offer.readResource(read.params.uri, ctx.mcpReq.signal),
        );
      }
    },
  });
  const mcp = createMcpHttpHandler(factory, { maxRequestBodyBytes: TOOLS_DEFAULTS.maxRequestBodyBytes }, (error) =>
    console.error('[tools] /mcp/w failed:', error),
  );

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
      workspaceOf.set(request, id);
      await mcp(request, response);
    },
  );

  return Object.assign(router, {
    close: async () => {
      await mcp.close();
      await workspaceTools.close();
    },
  });
}
