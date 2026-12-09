import {
  type CallToolResult,
  createMcpHttpHandler,
  createMcpServer,
  type McpHostHandler,
  type McpServer,
} from '@cubicecho/mcp-host';
import { GraphQLError } from 'graphql';
import { z } from 'zod';
import { findAgent, listAgents } from '../agents/catalogue.ts';
import { version } from '../config.ts';
import { AGENT_TOOLS_DEFAULTS, type AgentToolsSettings } from '../defaults.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
import { type McpTaskView, readMcpTask, type TaskAnchor } from './mcp-task.ts';
import { actAndWait, giveMessage } from './run-agent.ts';
import { createTaskResult, createTasksExtension, declaresTasks } from './tasks-extension.ts';
import { AgentTool, McpTaskStatus } from './vocabulary.ts';

// Root `/mcp`: ai-router's own tools. Agents are listed and given work; a client that takes MCP tasks follows the
// work with `tasks/*`, any other waits for the answer.

/** Where root `/mcp` is mounted. Only this path: a workspace's tools are under `/mcp/w/`. */
export const AGENT_TOOLS_PATH = '/mcp';

/** The server's name, as clients show it. */
const SERVER_NAME = 'ai-router';
/** Orientation for the model. */
const INSTRUCTIONS =
  'ai-router runs agents: a workspace\'s tools with one of its runners. list_agents names them; run_agent gives one a message and answers with what it did. Continue the same task with run_agent\'s "task".';

/** `run_agent`'s arguments. */
const runAgentInput = z.object({
  agent: z.string().min(1).describe('The agent, as list_agents names it: `<workspace>` or `<workspace>/<runner>`.'),
  message: z.string().min(1).describe('What to do, or the next thing to say to the task.'),
  system: z.string().optional().describe("The caller's prompt, put before the conversation. Only for a new task."),
  task: z
    .string()
    .optional()
    .describe("A task id to continue, from an earlier answer's `task.id`. Left out, a new task is made."),
});

/**
 * A tool's answer as one text block.
 *
 * @param text - What to say.
 * @param structuredContent - The same as data, when there is any.
 * @param isError - Whether it is a refusal or a failure.
 * @returns The result.
 */
function said(text: string, structuredContent?: Record<string, unknown>, isError = false): CallToolResult {
  return {
    content: [{ type: 'text', text }],
    ...(structuredContent === undefined ? {} : { structuredContent }),
    ...(isError ? { isError } : {}),
  };
}

/**
 * What a client that waited gets: the answer, the question, or where the task is when the wait ran out.
 *
 * @param anchor - The MCP task's start.
 * @param view - The MCP task as last read.
 * @returns The tool's result.
 */
function waitedResult(anchor: TaskAnchor, view: McpTaskView | undefined): CallToolResult {
  if (view === undefined) {
    return said(`Task ${anchor.taskId} is gone.`, undefined, true);
  }
  const { state, task } = view;
  const about = { task: { id: task.id, title: task.title, status: task.status } };
  const toContinue = `call ${AgentTool.Run} with task "${task.id}"`;
  if (state.status === McpTaskStatus.Completed) {
    return state.result;
  }
  if (state.status === McpTaskStatus.InputRequired) {
    const text = `${state.question}\n\nThe agent is waiting for an answer: ${toContinue} and the answer as message.`;
    return said(text, { ...about, question: state.question });
  }
  if (state.status === McpTaskStatus.Cancelled) {
    return said(state.statusMessage, about, true);
  }
  const text = `Task ${task.id} is still going (${state.statusMessage}). To say more to it, ${toContinue}.`;
  return said(text, about);
}

/**
 * Registers `list_agents` and `run_agent` on a server instance.
 *
 * @param mcp - The instance serving one request.
 * @param runtime - The runtime.
 * @param settings - The waits and what task results advertise.
 */
function registerTools(mcp: McpServer, runtime: TaskRuntime, settings: AgentToolsSettings): void {
  mcp.registerTool(
    AgentTool.List,
    {
      description:
        "Every agent: a workspace's tools with one of its runners, as `<workspace>/<runner>`, and `<workspace>` for its default runner. Each with its harness and model.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => {
      const agents = (await listAgents(runtime.db)).map(({ name, workspaceSlug, runner, harness, model }) => ({
        name,
        workspace: workspaceSlug,
        runner,
        harness,
        model,
      }));
      return said(JSON.stringify(agents), { agents });
    },
  );
  mcp.registerTool(
    AgentTool.Run,
    {
      description:
        "Gives an agent a message: a new task on its runner, with `system` as the prompt, or with `task` the next message of that task. Answers with the agent's reply once its run ends, and `structuredContent` { task, run, toolCalls, usage }. When the agent asks something, answer it with `task`.",
      inputSchema: runAgentInput,
    },
    async (input, ctx) => {
      const target = await findAgent(runtime.db, input.agent);
      if (target === undefined) {
        return said(`There is no agent "${input.agent}". ${AgentTool.List} names them.`, undefined, true);
      }
      const act = () => giveMessage(runtime, target, input);
      try {
        if (declaresTasks(mcp.server.getClientCapabilities())) {
          const view = await readMcpTask(runtime.db, await act());
          if (view === undefined) {
            throw new Error('The task run_agent made is gone.');
          }
          return createTaskResult(view, settings);
        }
        const { signal } = ctx.mcpReq;
        const { anchor, view } = await actAndWait(runtime, target.workspaceId, act, signal, settings.waitTimeoutMs);
        return waitedResult(anchor, view);
      } catch (error) {
        if (error instanceof GraphQLError) {
          return said(error.message, undefined, true);
        }
        throw error;
      }
    },
  );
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
    instructions: INSTRUCTIONS,
    extensions: [createTasksExtension(runtime, settings)],
    register: (mcp) => registerTools(mcp, runtime, settings),
  });
  return createMcpHttpHandler(factory, { maxRequestBodyBytes: settings.maxRequestBodyBytes }, (error) =>
    console.error('[agent-tools] /mcp failed:', error),
  );
}
