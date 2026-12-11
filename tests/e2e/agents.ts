import type { FetchTarget } from '@cubicecho/mcp-host/testing';
import { z } from 'zod';
import { AGENT_TOOLS_PATH } from '../../server/agent-tools/door.ts';
import { anchorOf } from '../../server/agent-tools/mcp-task.ts';
import { McpTaskStatus } from '../../server/agent-tools/vocabulary.ts';
import { connectTasksClient, type TasksClient } from '../agent-tools/tasks-client.ts';

// Driving tasks as an agent does: `run_agent` on root /mcp, from a client that declared the Tasks extension, followed
// with `tasks/get` until it needs nothing more of the worker.

/** How often a followed task is checked. */
const FOLLOW_INTERVAL_MS = 100;

/** Where a followed MCP task stopped: it ended, or the agent asked something. */
const SETTLED: readonly unknown[] = [McpTaskStatus.Completed, McpTaskStatus.InputRequired, McpTaskStatus.Cancelled];

/** A settled task's tool result, as far as a test reads it. */
const resultSchema = z.looseObject({
  content: z.array(z.looseObject({ text: z.string().optional() })).optional(),
  isError: z.boolean().optional(),
});

/** What an agent answered. */
export interface Answered {
  /** Where the MCP task stopped: `completed`, `input_required` or `cancelled`. */
  status: string;
  /** The ai-router task it ran. */
  taskId: string;
  /** The answer's text, the question, or the error's message. */
  content: string;
  isError: boolean;
}

/** A call's message, and what else `run_agent` takes. */
export interface AskOptions {
  /** The caller's prompt, for a new task. */
  system?: string;
  /** The ai-router task to continue. */
  taskId?: string;
  /** How long the task may take to settle. */
  timeoutMs: number;
}

/**
 * Connects an MCP client, declaring the Tasks extension, to the app's root `/mcp` over HTTP.
 *
 * @param base - The app's address.
 * @returns The client. Close it after the test.
 */
export function connectAgents(base: string): Promise<TasksClient> {
  const target: FetchTarget = {
    fetch: async (request) => {
      const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
      return fetch(`${base}${AGENT_TOOLS_PATH}`, {
        method: request.method,
        headers: request.headers,
        body: hasBody ? await request.arrayBuffer() : undefined,
        signal: request.signal,
      });
    },
  };
  return connectTasksClient(target);
}

/**
 * Gives an agent a message with `run_agent` and follows the MCP task it answers until it settles.
 *
 * @param client - A client from {@link connectAgents}.
 * @param agent - The agent: `<workspace>/<runner>`.
 * @param message - What to say.
 * @param options - The prompt, the task it continues, and how long to wait.
 * @returns Where it settled.
 */
export async function askAgent(
  client: TasksClient,
  agent: string,
  message: string,
  { system, taskId, timeoutMs }: AskOptions,
): Promise<Answered> {
  const started = await client.runAgent({
    agent,
    message,
    ...(system === undefined ? {} : { system }),
    ...(taskId === undefined ? {} : { task: taskId }),
  });
  const mcpTaskId = String(started.taskId);
  const anchor = anchorOf(mcpTaskId);
  if (anchor === undefined) {
    throw new Error(`run_agent answered no task: ${JSON.stringify(started)}`);
  }
  const settled = await vi.waitFor(
    async () => {
      const got = await client.get(mcpTaskId);
      if (!SETTLED.includes(got.status)) {
        throw new Error(`The task is still ${String(got.status)}: ${String(got.statusMessage)}`);
      }
      return got;
    },
    { timeout: timeoutMs, interval: FOLLOW_INTERVAL_MS },
  );
  const result = resultSchema.parse(settled.result ?? {});
  const content = result.content?.[0]?.text ?? String(settled.statusMessage ?? '');
  return { status: String(settled.status), taskId: anchor.taskId, content, isError: result.isError ?? false };
}
