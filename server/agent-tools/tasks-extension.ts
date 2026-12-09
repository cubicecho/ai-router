import {
  type CallToolResult,
  type ElicitRequest,
  type McpExtension,
  ProtocolError,
  ProtocolErrorCode,
} from '@cubicecho/mcp-host';
import { GraphQLError } from 'graphql';
import { z } from 'zod';
import type { AgentToolsSettings } from '../defaults.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
import { closeTask, sendToTask, stopTask } from '../tasks/service.ts';
import { TaskStatus } from '../tasks/vocabulary.ts';
import { anchorOf, type McpTaskView, readMcpTask } from './mcp-task.ts';
import { ElicitAction, McpTaskStatus, TASKS_EXTENSION_ID, TaskMethod } from './vocabulary.ts';

// MCP's Tasks extension over ai-router's tasks: `run_agent` answers a task, and the client follows it with
// `tasks/get`, answers it with `tasks/update`, and stops it with `tasks/cancel`.

/** The method an input request asks the client with. */
const ELICIT_METHOD = 'elicitation/create';
/** The one field of the form an agent's question is asked with. */
const ANSWER_FIELD = 'answer';
/** What the task is told when the person declines or dismisses the question. */
const DECLINED_MESSAGE = 'The person declined to answer.';
/** What a question with no text asks. */
const UNWORDED_QUESTION = 'The agent needs an answer to go on.';

/** `tasks/get` and `tasks/cancel`'s params. */
const taskParamsSchema = z.looseObject({ taskId: z.string() });
/**
 * `tasks/update`'s params. Its `inputResponses`, the answers by key, reach the handler as `ctx.mcpReq.inputResponses`
 * on the modern era, which lifts them out of the params; they are read from the params where nothing lifted them.
 */
const updateParamsSchema = z.looseObject({
  taskId: z.string(),
  inputResponses: z.record(z.string(), z.unknown()).optional(),
});
/** An elicitation's answer, as far as this extension reads it. */
const elicitAnswerSchema = z.looseObject({
  action: z.enum([ElicitAction.Accept, ElicitAction.Decline, ElicitAction.Cancel]),
  content: z.record(z.string(), z.unknown()).optional(),
});

/** What a client says of the extensions it takes, in its capabilities. */
interface DeclaredCapabilities {
  extensions?: Record<string, unknown>;
}

/**
 * Whether a client declared the Tasks extension in its capabilities: on the 2026-07-28 revision, the ones its
 * request carries.
 *
 * @param capabilities - The client's capabilities, as the server instance serving the request read them.
 * @returns True when it takes task results.
 */
export function declaresTasks(capabilities: DeclaredCapabilities | undefined): boolean {
  return Object.hasOwn(capabilities?.extensions ?? {}, TASKS_EXTENSION_ID);
}

/**
 * The fields every answer about a task carries.
 *
 * @param view - The MCP task.
 * @param settings - The advertised ttl and poll interval.
 * @returns Its id, status, times, ttl and poll interval.
 */
function baseFields(view: McpTaskView, settings: AgentToolsSettings) {
  return {
    taskId: view.taskId,
    status: view.state.status,
    createdAt: view.createdAt.toISOString(),
    lastUpdatedAt: view.lastUpdatedAt.toISOString(),
    ttlMs: settings.taskTtlMs,
    pollIntervalMs: settings.pollIntervalMs,
  };
}

/**
 * The input requests of a task that asked something: one form, its message the agent's question, with one text field.
 *
 * @param question - What the agent asked.
 * @param key - The request's key, which `tasks/update` answers under.
 * @returns The requests.
 */
function questionOf(question: string, key: string): Record<string, ElicitRequest> {
  return {
    [key]: {
      method: ELICIT_METHOD,
      params: {
        mode: 'form',
        message: question === '' ? UNWORDED_QUESTION : question,
        requestedSchema: {
          type: 'object',
          properties: { [ANSWER_FIELD]: { type: 'string', title: 'Answer', description: 'Your reply to the agent.' } },
          required: [ANSWER_FIELD],
        },
      },
    },
  };
}

/**
 * A task as `tasks/get` answers it.
 *
 * @param view - The MCP task.
 * @param settings - The advertised ttl and poll interval.
 * @returns The answer: what each status carries beside the common fields.
 */
export function taskFields(view: McpTaskView, settings: AgentToolsSettings): Record<string, unknown> {
  const base = baseFields(view, settings);
  const { state } = view;
  if (state.status === McpTaskStatus.Completed) {
    return { ...base, result: state.result };
  }
  if (state.status === McpTaskStatus.InputRequired) {
    return { ...base, statusMessage: state.question, inputRequests: questionOf(state.question, state.key) };
  }
  return { ...base, statusMessage: state.statusMessage };
}

/**
 * The `CreateTaskResult` `run_agent` answers a client that declared the extension.
 *
 * @param view - The MCP task it made.
 * @param settings - The advertised ttl and poll interval.
 * @returns The tool's result, `resultType: "task"`.
 */
export function createTaskResult(view: McpTaskView, settings: AgentToolsSettings): CallToolResult {
  const statusMessage = 'statusMessage' in view.state ? { statusMessage: view.state.statusMessage } : {};
  return { content: [], resultType: 'task', ...baseFields(view, settings), ...statusMessage };
}

/**
 * Refuses a request with invalid params.
 *
 * @param message - What is wrong.
 * @returns The error, to throw.
 */
function refused(message: string): ProtocolError {
  return new ProtocolError(ProtocolErrorCode.InvalidParams, message);
}

/**
 * Builds the Tasks extension.
 *
 * @param runtime - The runtime its tasks live in.
 * @param settings - The advertised ttl and poll interval.
 * @returns The extension, for `createMcpServer`.
 */
export function createTasksExtension(runtime: TaskRuntime, settings: AgentToolsSettings): McpExtension {
  /**
   * Reads the MCP task an id names.
   *
   * @param mcpTaskId - The id.
   * @returns It.
   * @throws InvalidParams for an id that names no task.
   */
  const viewOf = async (mcpTaskId: string): Promise<McpTaskView> => {
    const anchor = anchorOf(mcpTaskId);
    const view = anchor === undefined ? undefined : await readMcpTask(runtime.db, anchor);
    if (view === undefined) {
      throw refused(`There is no task ${mcpTaskId}.`);
    }
    return view;
  };

  /**
   * Runs a change through the task service, its refusals told as invalid params.
   *
   * @param change - The change.
   */
  const refusalsAsParams = async (change: () => Promise<unknown>): Promise<void> => {
    try {
      await change();
    } catch (error) {
      if (error instanceof GraphQLError) {
        throw refused(error.message);
      }
      throw error;
    }
  };

  /**
   * The text an answer gives the task: the field typed, or that the person declined.
   *
   * @param response - The answer, as the client sent it.
   * @returns The text.
   * @throws InvalidParams for an answer that is no elicitation result, or an accepted one with no text.
   */
  const answerText = (response: unknown): string => {
    const parsed = elicitAnswerSchema.safeParse(response);
    if (!parsed.success) {
      throw refused(`The answer is not an elicitation result: ${parsed.error.message}`);
    }
    if (parsed.data.action !== ElicitAction.Accept) {
      return DECLINED_MESSAGE;
    }
    const text = parsed.data.content?.[ANSWER_FIELD];
    if (typeof text !== 'string' || text.trim() === '') {
      throw refused(`An accepted answer needs its "${ANSWER_FIELD}" field.`);
    }
    return text;
  };

  return {
    id: TASKS_EXTENSION_ID,
    setup(ctx) {
      ctx.capability({});
      ctx.setRequestHandler(TaskMethod.Get, { params: taskParamsSchema }, async ({ taskId }) =>
        taskFields(await viewOf(taskId), settings),
      );
      ctx.setRequestHandler(TaskMethod.Update, { params: updateParamsSchema }, async (params, request) => {
        const { taskId } = params;
        const inputResponses = request.mcpReq.inputResponses ?? params.inputResponses ?? {};
        const view = await viewOf(taskId);
        if (view.state.status !== McpTaskStatus.InputRequired) {
          throw refused(`Task ${taskId} asks nothing now: it is ${view.state.status}.`);
        }
        const { key } = view.state;
        const isAnswered = Object.hasOwn(inputResponses, key);
        if (!isAnswered) {
          throw refused(`Answer the outstanding input request "${key}".`);
        }
        const text = answerText(inputResponses[key]);
        await refusalsAsParams(() => sendToTask(runtime, view.task.id, text));
        return {};
      });
      ctx.setRequestHandler(TaskMethod.Cancel, { params: taskParamsSchema }, async ({ taskId }) => {
        const view = await viewOf(taskId);
        const { status } = view.state;
        if (status === McpTaskStatus.Completed || status === McpTaskStatus.Cancelled) {
          throw refused(`Task ${taskId} has ended: it is ${status}.`);
        }
        const isOpen = view.task.status === TaskStatus.Queued || view.task.status === TaskStatus.Running;
        await refusalsAsParams(() => (isOpen ? stopTask(runtime, view.task.id) : closeTask(runtime, view.task.id)));
        return taskFields(await viewOf(taskId), settings);
      });
    },
  };
}
