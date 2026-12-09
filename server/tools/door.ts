import { createMcpHttpHandler, createMcpServer } from '@cubicecho/mcp-host';
import { HttpStatus } from '@cubicecho/server-kit/http';
import express, { type Request, type Response, Router } from 'express';
import { version } from '../config.ts';
import type { DB } from '../db/client.ts';
import { TOOLS_DEFAULTS } from '../defaults.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { CLIENT_NAME } from './server-rows.ts';
import { createSpaceTools, type ExtraTools } from './space-tools.ts';

export type { ExtraTool, ExtraToolResult, ExtraTools } from './space-tools.ts';

/** The JSON-RPC code of a refusal that is no method's error, as MCP's HTTP transports answer it. */
const JSON_RPC_SERVER_ERROR = -32_000;

/** What the tools door is built from. */
export interface ToolsDoorDeps {
  db: DB;
  box: SecretBox;
  /** Tools offered beside the servers' in every space, such as the tasks' `start_task`. */
  extraTools?: ExtraTools;
}

/** The `/mcp` router, and how to close what it keeps open. */
export type ToolsDoor = Router & {
  /** Ends open MCP exchanges, then closes every server's connection and child. Called once, on shutdown. */
  close: () => Promise<void>;
};

/** The space a request is for, as the router found it, read back by the MCP server built for that request. */
interface SpaceOfRequest {
  id: string;
  slug: string;
}

/**
 * Builds a space's `/mcp`: one Streamable HTTP endpoint serving both protocol eras, whose tools are the tools of the
 * space's servers, each as `<server>__<tool>`, then the extra tools. A call goes to the server that owns the tool.
 *
 * @param deps - The database, the secret box, and the extra tools.
 * @returns The router, mounted at `/s/:space/mcp`, with `close` for shutdown.
 */
export function createToolsDoor({ db, box, extraTools }: ToolsDoorDeps): ToolsDoor {
  const spaceTools = createSpaceTools({ db, box, ...(extraTools === undefined ? {} : { extraTools }) });
  const spaceOf = new WeakMap<object, SpaceOfRequest>();

  const factory = createMcpServer({
    name: CLIENT_NAME,
    version: version(),
    capabilities: { tools: {} },
    register: (mcp, request) => {
      const space = request.nodeRequest === undefined ? undefined : spaceOf.get(request.nodeRequest);
      if (space === undefined) {
        return;
      }
      mcp.server.setRequestHandler('tools/list', async () => ({ tools: await spaceTools.list(space.id, space.slug) }));
      mcp.server.setRequestHandler('tools/call', (call, ctx) =>
        spaceTools.call(space.id, space.slug, call.params.name, call.params.arguments, ctx.mcpReq.signal),
      );
    },
  });
  const mcp = createMcpHttpHandler(factory, { maxRequestBodyBytes: TOOLS_DEFAULTS.maxRequestBodyBytes }, (error) =>
    console.error('[tools] /mcp failed:', error),
  );

  const router = Router({ mergeParams: true });
  router.all(
    '/',
    express.json({ limit: TOOLS_DEFAULTS.maxRequestBodyBytes }),
    async (request: Request<{ space: string }>, response: Response) => {
      const slug = request.params.space;
      const id = await spaceTools.spaceId(slug);
      if (id === null) {
        response.status(HttpStatus.NotFound).json({
          jsonrpc: '2.0',
          error: { code: JSON_RPC_SERVER_ERROR, message: `No space is called ${slug}.` },
          id: null,
        });
        return;
      }
      spaceOf.set(request, { id, slug });
      await mcp(request, response);
    },
  );

  return Object.assign(router, {
    close: async () => {
      await mcp.close();
      await spaceTools.close();
    },
  });
}
