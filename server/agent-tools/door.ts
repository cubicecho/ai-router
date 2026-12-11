import { createMcpHttpHandler, createMcpServer, type McpHostHandler, type McpServer } from '@cubicecho/mcp-host';
import { version } from '../config.ts';
import { AGENT_TOOLS_DEFAULTS, type AgentToolsSettings } from '../defaults.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
import { createTasksExtension, declaresTasks } from './tasks-extension.ts';
import {
  AGENT_TOOLS_INSTRUCTIONS,
  LIST_AGENTS_SPEC,
  listAgentsResult,
  RUN_AGENT_SPEC,
  runAgentResult,
} from './tools.ts';
import { AgentTool } from './vocabulary.ts';

// Root `/mcp`: ai-router's own tools. Agents are listed and given work. A client that takes MCP tasks follows the
// work with `tasks/*`; any other gets the task id at once and checks on it with `run_agent`.

/** Where root `/mcp` is mounted. Only this path: a workspace's tools are under `/mcp/w/`. */
export const AGENT_TOOLS_PATH = '/mcp';

/** The server's name, as clients show it. */
const SERVER_NAME = 'ai-router';

/**
 * Registers `list_agents` and `run_agent` on a server instance.
 *
 * @param mcp - The instance serving one request.
 * @param runtime - The runtime.
 * @param settings - The waits and what task results advertise.
 */
function registerTools(mcp: McpServer, runtime: TaskRuntime, settings: AgentToolsSettings): void {
  mcp.registerTool(AgentTool.List, LIST_AGENTS_SPEC, () => listAgentsResult(runtime));
  mcp.registerTool(AgentTool.Run, RUN_AGENT_SPEC, (input, ctx) => {
    const takesTasks = declaresTasks(mcp.server.getClientCapabilities());
    return runAgentResult(runtime, settings, { takesTasks, signal: ctx.mcpReq.signal }, input);
  });
}

/**
 * Builds root `/mcp`: `list_agents` and `run_agent`, with the Tasks extension, on both protocol eras.
 *
 * @param runtime - The runtime its tasks live in.
 * @param overrides - Settings that replace `AGENT_TOOLS_DEFAULTS`, such as a short wait in tests.
 * @returns The handler, to mount with `app.all(AGENT_TOOLS_PATH, …)`; `close()` it on shutdown.
 */
export function createAgentToolsDoor(
  runtime: TaskRuntime,
  overrides: Partial<AgentToolsSettings> = {},
): McpHostHandler {
  const settings = { ...AGENT_TOOLS_DEFAULTS, ...overrides };
  const factory = createMcpServer({
    name: SERVER_NAME,
    version: version(),
    instructions: AGENT_TOOLS_INSTRUCTIONS,
    extensions: [createTasksExtension(runtime, settings)],
    register: (mcp) => registerTools(mcp, runtime, settings),
  });
  return createMcpHttpHandler(factory, { maxRequestBodyBytes: settings.maxRequestBodyBytes }, (error) =>
    console.error('[agent-tools] /mcp failed:', error),
  );
}
