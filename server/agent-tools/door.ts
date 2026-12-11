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
import { TaskStatus } from '../tasks/vocabulary.ts';
import { type McpTaskView, readMcpTask, type TaskAnchor } from './mcp-task.ts';
import { type AgentTask, checkTask, continueTask, findTask, giveMessage, stopAgentTask } from './run-agent.ts';
import { createTaskResult, createTasksExtension, declaresTasks } from './tasks-extension.ts';
import { AgentTool, McpTaskStatus } from './vocabulary.ts';

// Root `/mcp`: ai-router's own tools. Agents are listed and given work. A client that takes MCP tasks follows the
// work with `tasks/*`; any other gets the task id at once and checks on it with `run_agent`.

/** Where root `/mcp` is mounted. Only this path: a workspace's tools are under `/mcp/w/`. */
export const AGENT_TOOLS_PATH = '/mcp';

/** The server's name, as clients show it. */
const SERVER_NAME = 'ai-router';
/** Orientation for the model. */
const INSTRUCTIONS =
  'ai-router runs agents: a workspace\'s tools with one of its runners. list_agents names them. run_agent starts a task on one and answers at once with its id; call run_agent with that "task" to check on it, with "task" and "message" to steer, continue or answer it, and with "task" and "stop" to stop it.';

/** `run_agent`'s arguments. */
const runAgentInput = z.object({
  agent: z
    .string()
    .min(1)
    .optional()
    .describe('The agent to start a task on, as list_agents names it: `<workspace>/<runner>`.'),
  message: z
    .string()
    .min(1)
    .optional()
    .describe(
      'What to do. With `task`: the next thing to say, which steers a running task, or continues an idle one or answers its question.',
    ),
  system: z.string().optional().describe("The caller's prompt, put before the conversation. Only for a new task."),
  task: z
    .string()
    .min(1)
    .optional()
    .describe(
      "A task id, from an earlier answer's `task.id`. Alone, checks on the task: waits a while for it to finish.",
    ),
  stop: z.boolean().optional().describe('With `task` alone: stops the task.'),
});
type RunAgentInput = z.infer<typeof runAgentInput>;

/** How a `run_agent` call is served. */
interface RunAgentCall {
  runtime: TaskRuntime;
  settings: AgentToolsSettings;
  /** Whether the client declared the Tasks extension: a start or a message answers a task handle. */
  takesTasks: boolean;
  /** The client leaving: a check stops waiting. */
  signal: AbortSignal;
}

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
 * How to check on a task, as an answer ends.
 *
 * @param taskId - The task.
 * @returns The sentence.
 */
function checkHint(taskId: string): string {
  return `Call \`${AgentTool.Run}\` with \`{ "task": "${taskId}" }\` to check on it.`;
}

/**
 * The refusal for an agent that isn't there.
 *
 * @param name - The name the caller gave.
 * @returns The error result.
 */
function noAgent(name: string): CallToolResult {
  return said(`There is no agent "${name}". ${AgentTool.List} names them.`, undefined, true);
}

/**
 * What a client that took Tasks gets for a start or a message: the MCP task that follows it.
 *
 * @param call - The call.
 * @param anchor - Where the MCP task starts.
 * @returns The `CreateTaskResult`.
 */
async function taskHandle(call: RunAgentCall, anchor: TaskAnchor): Promise<CallToolResult> {
  const view = await readMcpTask(call.runtime.db, anchor);
  if (view === undefined) {
    throw new Error('The task run_agent made is gone.');
  }
  return createTaskResult(view, call.settings);
}

/**
 * What a check answers: the answer, the question with how to answer it, that the task was stopped, or that it is
 * still working and what it is doing.
 *
 * @param task - The task checked.
 * @param view - Its latest MCP task, or undefined when the task is gone.
 * @returns The tool's result.
 */
function checkedResult(task: AgentTask, view: McpTaskView | undefined): CallToolResult {
  if (view === undefined) {
    return said(`Task \`${task.id}\` is gone.`, undefined, true);
  }
  const { state } = view;
  if (state.status === McpTaskStatus.Completed) {
    return state.result;
  }
  const about = { task: { id: task.id, agent: task.agent, title: view.task.title, status: view.task.status } };
  if (state.status === McpTaskStatus.InputRequired) {
    const answer = `{ "task": "${task.id}", "message": "<your answer>" }`;
    const text = `Task \`${task.id}\` asks:\n\n${state.question}\n\nAnswer with \`${AgentTool.Run}\` and \`${answer}\`.`;
    return said(text, { ...about, question: state.question });
  }
  if (state.status === McpTaskStatus.Cancelled) {
    return said(`Task \`${task.id}\`: ${state.statusMessage}`, about, true);
  }
  const text = `Task \`${task.id}\` on \`${task.agent}\` is still working (${state.statusMessage}). ${checkHint(task.id)} Add a \`message\` to steer it.`;
  return said(text, about);
}

/**
 * Starts a task on the agent the call names.
 *
 * @param call - The call.
 * @param input - Its arguments, without `task`.
 * @returns The task id at once, or a task handle for a client that took Tasks.
 */
async function startTask(call: RunAgentCall, input: RunAgentInput): Promise<CallToolResult> {
  const { agent, message, system } = input;
  if (agent === undefined || message === undefined) {
    return said(
      'Give `agent` and `message` to start a task, or `task` to check on, continue or stop one.',
      undefined,
      true,
    );
  }
  const target = await findAgent(call.runtime.db, agent);
  if (target === undefined) {
    return noAgent(agent);
  }
  const anchor = await giveMessage(call.runtime, target, { message, system });
  if (call.takesTasks) {
    return taskHandle(call, anchor);
  }
  const { taskId } = anchor;
  const text = `Started task \`${taskId}\` on \`${target.name}\`. ${checkHint(taskId)}`;
  return said(text, { task: { id: taskId, agent: target.name, status: TaskStatus.Queued } });
}

/**
 * Serves `run_agent`: starts a task, or checks on, continues, answers or stops the one `task` names.
 *
 * @param call - The call.
 * @param input - Its arguments.
 * @returns The tool's result.
 */
async function runAgent(call: RunAgentCall, input: RunAgentInput): Promise<CallToolResult> {
  if (input.task === undefined) {
    return startTask(call, input);
  }
  const { runtime, settings } = call;
  const target = input.agent === undefined ? undefined : await findAgent(runtime.db, input.agent);
  if (input.agent !== undefined && target === undefined) {
    return noAgent(input.agent);
  }
  const task = await findTask(runtime.db, input.task, target?.workspaceId);
  if (task === undefined) {
    const where = target === undefined ? 'There is' : `The workspace "${target.workspaceSlug}" has`;
    return said(`${where} no task ${input.task}.`, undefined, true);
  }
  if (input.stop === true) {
    if (input.message !== undefined) {
      return said('`stop` takes no `message`: give `task` and `stop` alone.', undefined, true);
    }
    const stopped = await stopAgentTask(runtime, task.id);
    const about = { task: { id: task.id, agent: task.agent, status: stopped.status } };
    return said(`Stopped task \`${task.id}\`: it is ${stopped.status}.`, about);
  }
  if (input.message === undefined) {
    return checkedResult(task, await checkTask(runtime, task, call.signal, settings.checkWaitMs));
  }
  const { anchor, isSteered } = await continueTask(runtime, task.id, input.message);
  if (call.takesTasks) {
    return taskHandle(call, anchor);
  }
  const status = isSteered ? TaskStatus.Running : TaskStatus.Queued;
  const what = isSteered ? 'is running: its run takes the message now' : 'is queued again with the message';
  const text = `Task \`${task.id}\` on \`${task.agent}\` ${what}. ${checkHint(task.id)}`;
  return said(text, { task: { id: task.id, agent: task.agent, status } });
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
        "Every agent: a workspace's tools with one of its runners, as `<workspace>/<runner>`. Each with its harness and model.",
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
        'Gives an agent work, as a task. With `agent` and `message` (and `system`, a prompt): starts a task on the agent and answers at once with its id, in `structuredContent.task.id`. With `task` alone: checks on it, waiting up to 30 seconds for it to finish, and answers with the reply, the question it asks, the failure, or what it is doing. With `task` and `message`: steers a running task, or continues an idle one or answers its question. With `task` and `stop: true`: stops it.',
      inputSchema: runAgentInput,
    },
    async (input, ctx) => {
      const takesTasks = declaresTasks(mcp.server.getClientCapabilities());
      try {
        return await runAgent({ runtime, settings, takesTasks, signal: ctx.mcpReq.signal }, input);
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
