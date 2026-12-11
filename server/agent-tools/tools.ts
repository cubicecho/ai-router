import type { CallToolResult, Tool } from '@cubicecho/mcp-host';
import { GraphQLError } from 'graphql';
import { z } from 'zod';
import { type Agent, findAgent, listAgents } from '../agents/catalogue.ts';
import { AGENTS_SERVER_NAME } from '../consts.ts';
import type { AgentToolsSettings } from '../defaults.ts';
import { hasAgentsServer, workspacesWithAgentsServer } from '../servers/builtin.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
import { TaskStatus } from '../tasks/vocabulary.ts';
import type { InProcessServer } from '../tools/workspace-tools.ts';
import { type McpTaskView, readMcpTask, type TaskAnchor } from './mcp-task.ts';
import { type AgentTask, checkTask, continueTask, findTask, giveMessage, stopAgentTask } from './run-agent.ts';
import { createTaskResult, createTasksExtension, declaresTasks } from './tasks-extension.ts';
import { AgentTool, McpTaskStatus } from './vocabulary.ts';

// `list_agents` and `run_agent`: what root `/mcp` serves, and what the tools door serves in-process as the built-in
// `agents` server's `agents__list_agents` and `agents__run_agent`. One implementation for both.

/** Orientation for the model, on root `/mcp`. */
export const AGENT_TOOLS_INSTRUCTIONS =
  'ai-router runs agents: a workspace\'s tools with one of its runners. list_agents names them. run_agent starts a task on one and answers at once with its id; call run_agent with that "task" to check on it, with "task" and "message" to steer, continue or answer it, and with "task" and "stop" to stop it.';

/** `list_agents`'s arguments: none. */
const listAgentsInput = z.object({});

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

/** `list_agents`, as it is registered. */
export const LIST_AGENTS_SPEC = {
  description:
    "Every agent that takes work: a workspace's tools with one of its runners, as `<workspace>/<runner>`. Each with its harness and model. A workspace that has the built-in agents server on starts agents, so its own are left out.",
  inputSchema: listAgentsInput,
  annotations: { readOnlyHint: true },
};

/** `run_agent`, as it is registered. */
export const RUN_AGENT_SPEC = {
  description:
    'Gives an agent work, as a task. With `agent` and `message` (and `system`, a prompt): starts a task on the agent and answers at once with its id, in `structuredContent.task.id`. With `task` alone: checks on it, waiting up to 30 seconds for it to finish, and answers with the reply, the question it asks, the failure, or what it is doing. With `task` and `message`: steers a running task, or continues an idle one or answers its question. With `task` and `stop: true`: stops it.',
  inputSchema: runAgentInput,
};

/** The section the built-in server adds to a workspace's merged instructions. */
export const AGENTS_SERVER_INSTRUCTIONS =
  'ai-router\'s agents: a workspace\'s tools with one of its runners, named `<workspace>/<runner>`. `list_agents` names those that take work. `run_agent` with `agent` and `message` starts a task and answers at once with its id (`structuredContent.task.id`); it never waits for the answer. Then call `run_agent` with `{ "task": "<id>" }` to check on it (it waits up to 30 seconds and answers with the reply, a question, a failure or what the task is doing), with `task` and `message` to steer a running task, continue an idle one or answer its question, and with `task` and `stop: true` to stop it. Start several tasks before checking any to run them side by side.';

/** How a call of one of the tools is served. */
export interface AgentToolCall {
  /** Whether the client declared the Tasks extension: a start or a message answers a task handle. */
  takesTasks: boolean;
  /** The client leaving: a check stops waiting. */
  signal: AbortSignal;
}

/** How a `run_agent` call is served. */
interface RunAgentCall extends AgentToolCall {
  runtime: TaskRuntime;
  settings: AgentToolsSettings;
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
 * The refusal for an agent whose workspace starts agents: a run there would see `run_agent`.
 *
 * @param agent - The agent's name.
 * @returns The error result.
 */
function startsAgents(agent: string): CallToolResult {
  return said(
    `The agent "${agent}" takes no work: its workspace has the built-in ${AGENTS_SERVER_NAME} server on, so it starts agents rather than runs them. ${AgentTool.List} names those that take work.`,
    undefined,
    true,
  );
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
  if (await hasAgentsServer(call.runtime.db, target.workspaceId)) {
    return startsAgents(target.name);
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
  if (await hasAgentsServer(runtime.db, task.workspaceId)) {
    return startsAgents(task.agent);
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
 * Serves `list_agents`: the agents that take work, leaving out those of workspaces that have the built-in server on.
 *
 * @param runtime - The runtime.
 * @returns The agents, as text and as data.
 */
export async function listAgentsResult(runtime: TaskRuntime): Promise<CallToolResult> {
  const starting = await workspacesWithAgentsServer(runtime.db);
  const agents = (await listAgents(runtime.db))
    .filter(({ workspaceId }: Agent) => !starting.has(workspaceId))
    .map(({ name, workspaceSlug, runner, harness, model }) => ({
      name,
      workspace: workspaceSlug,
      runner,
      harness,
      model,
    }));
  return said(JSON.stringify(agents), { agents });
}

/**
 * Serves `run_agent`, answering ai-router's coded refusals (an empty message, a runner taken off) as a result with
 * `isError`.
 *
 * @param runtime - The runtime.
 * @param settings - The waits and what task results advertise.
 * @param call - Whether the client takes Tasks, and its signal.
 * @param input - The arguments.
 * @returns The tool's result.
 */
export async function runAgentResult(
  runtime: TaskRuntime,
  settings: AgentToolsSettings,
  call: AgentToolCall,
  input: RunAgentInput,
): Promise<CallToolResult> {
  try {
    return await runAgent({ ...call, runtime, settings }, input);
  } catch (error) {
    if (error instanceof GraphQLError) {
      return said(error.message, undefined, true);
    }
    throw error;
  }
}

/**
 * A tool as MCP lists it.
 *
 * @param name - Its name.
 * @param spec - Its description, arguments and annotations.
 * @returns The listed tool.
 */
function listed(name: string, spec: { description: string; inputSchema: z.ZodObject; annotations?: object }): Tool {
  return {
    name,
    description: spec.description,
    // As the SDK lists a registered tool's arguments: the schema's own JSON Schema, for its input.
    inputSchema: { ...spec.inputSchema['~standard'].jsonSchema.input({ target: 'draft-2020-12' }), type: 'object' },
    ...(spec.annotations === undefined ? {} : { annotations: spec.annotations }),
  };
}

/** The two tools as MCP lists them: what `testServer` shows of the built-in server. */
export const AGENT_TOOL_LIST: readonly Tool[] = Object.freeze([
  listed(AgentTool.List, LIST_AGENTS_SPEC),
  listed(AgentTool.Run, RUN_AGENT_SPEC),
]);

/**
 * Builds the built-in `agents` server, as the tools door serves it in-process: the two tools over a runtime, called
 * by name, and root `/mcp`'s Tasks extension for the door to declare. A client that declared the extension gets a task
 * handle from `run_agent`; any other gets the task id at once.
 *
 * @param runtime - The runtime its tasks live in.
 * @param settings - The waits and what task results advertise.
 * @returns The server.
 */
export function createAgentsServer(runtime: TaskRuntime, settings: AgentToolsSettings): InProcessServer {
  return {
    tools: AGENT_TOOL_LIST,
    instructions: AGENTS_SERVER_INSTRUCTIONS,
    extensions: [createTasksExtension(runtime, settings)],
    call: async (name, args, signal, client) => {
      if (name === AgentTool.List) {
        return listAgentsResult(runtime);
      }
      if (name !== AgentTool.Run) {
        return said(`The ${AGENTS_SERVER_NAME} server has no tool ${name}.`, undefined, true);
      }
      const parsed = runAgentInput.safeParse(args ?? {});
      if (!parsed.success) {
        return said(`${AgentTool.Run}'s arguments don't fit: ${z.prettifyError(parsed.error)}`, undefined, true);
      }
      return runAgentResult(runtime, settings, { takesTasks: declaresTasks(client), signal }, parsed.data);
    },
  };
}
