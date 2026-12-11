import {
  createTransport,
  McpPool,
  type McpServerConfig,
  MINIMAL_CHILD_ENV,
  type TransportFactory,
} from '@cubicecho/agent-mcp-pool';
import type { LoopTool, OnQuestion, ToolSet } from './workspace-tools.ts';

// The worker's own MCP servers (`WORKER_SERVERS`), dialled by the run's child with agent-mcp-pool, and joined to the
// workspace's tools.

/** The name the worker's own servers see this client as. */
const CLIENT_NAME = '@cubicecho/ai-router-worker';
/** What a tool whose server gave no schema takes. */
const NO_PARAMETERS = { type: 'object', properties: {} };

/**
 * Starts each command child with exactly the minimal base environment and its row's own env, nothing else of the
 * worker's, as the app does for its servers.
 *
 * @param config - The row being dialled.
 * @param options - The pool's transport options.
 * @returns The transport.
 */
const exactEnvTransport: TransportFactory = (config, options) =>
  createTransport(config, { ...options, exactEnv: true });

/**
 * Connects the worker's own servers and lists their tools, each named `<server>__<tool>`. A server that fails to
 * connect is left out with a warning: the run goes on with the rest.
 *
 * @param rows - The servers, as the worker read them.
 * @param options - Who answers a server's question, the client's version, and how long connecting may take.
 * @returns The tools.
 */
export async function connectLocalTools(
  rows: readonly McpServerConfig[],
  options: { onQuestion: OnQuestion; version: string; timeoutMs: number },
): Promise<ToolSet> {
  const { onQuestion, version, timeoutMs } = options;
  const pool = new McpPool({
    clientName: CLIENT_NAME,
    clientVersion: version,
    childEnv: MINIMAL_CHILD_ENV,
    createTransport: exactEnvTransport,
    connectTimeoutMs: timeoutMs,
    onElicit: (_serverId, params) => onQuestion(params),
    log: { error: (message) => console.warn(`[ai-router-worker] local servers: ${message}`) },
  });
  await pool.sync([...rows]);
  for (const { label, status, error } of pool.state()) {
    if (status === 'error') {
      console.warn(`[ai-router-worker] left out the local server ${label}: ${error}`);
    }
  }
  const tools: LoopTool[] = pool.tools().map(({ function: { name, description, parameters } }) => ({
    type: 'function',
    function: { name, ...(description === undefined ? {} : { description }), parameters: parameters ?? NO_PARAMETERS },
  }));
  return {
    tools,
    call: (name, args, signal) => pool.call(name, args, signal === undefined ? {} : { signal }),
    close: () => pool.shutdown().catch(() => undefined),
  };
}

/**
 * The name the model calls a tool by.
 *
 * @param tool - The tool.
 * @returns Its name.
 */
function nameOf(tool: LoopTool): string {
  return tool.type === 'function' ? tool.function.name : tool.custom.name;
}

/**
 * Joins the workspace's tools and the worker's own. A local tool with the name of a workspace tool is left out, with
 * a warning: the workspace's wins, so what a workspace offers means the same on every worker.
 *
 * @param workspace - The workspace's tools.
 * @param local - The worker's own.
 * @returns Both, as one set. Closing it closes both.
 */
export function joinTools(workspace: ToolSet, local: ToolSet): ToolSet {
  const workspaceNames = new Set(workspace.tools.map(nameOf));
  const kept = local.tools.filter((tool) => {
    const isClash = workspaceNames.has(nameOf(tool));
    if (isClash) {
      console.warn(`[ai-router-worker] the workspace has a tool ${nameOf(tool)}: left out the local one`);
    }
    return !isClash;
  });
  return {
    tools: [...workspace.tools, ...kept],
    call: (name, args, signal) =>
      workspaceNames.has(name) ? workspace.call(name, args, signal) : local.call(name, args, signal),
    close: async () => {
      await Promise.all([workspace.close(), local.close()]);
    },
  };
}
