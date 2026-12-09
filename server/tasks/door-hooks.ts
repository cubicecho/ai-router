import { and, desc, eq } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { runs } from '../db/tables/runs.ts';
import { type Task, tasks } from '../db/tables/tasks.ts';
import { workspaceRunners } from '../db/tables/workspace-runners.ts';
import { workspaces } from '../db/tables/workspaces.ts';
import type { ExtraTools } from '../tools/door.ts';
import { isUuid } from '../workers/uuid.ts';
import { lastAnswer } from './conversation.ts';
import type { TaskRuntime } from './runtime.ts';
import { sendToTask, startTask } from './service.ts';

// How tasks reach apps through a workspace's /mcp: the task tools.

// The interface is the tools door's own `ExtraTools`.
export type { ExtraTools } from '../tools/door.ts';

/** The model name that means the workspace's default runner. */
export const DEFAULT_RUNNER_MODEL = 'agent';
/**
 * Finds a workspace by slug.
 *
 * @param runtime - The runtime.
 * @param slug - The slug.
 * @returns Its id, or undefined.
 */
async function workspaceIdOf(runtime: TaskRuntime, slug: string): Promise<string | undefined> {
  const [workspace] = await runtime.db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.slug, slug));
  return workspace?.id;
}

/**
 * Finds the runner a `model` names in a workspace.
 *
 * @param runtime - The runtime.
 * @param workspaceId - The workspace.
 * @param model - A runner's name, or `agent` for the default. A runner named `agent` wins over the default.
 * @returns The runner's id, null for the workspace's default, or undefined when it names none.
 */
async function runnerOf(runtime: TaskRuntime, workspaceId: string, model: string): Promise<string | null | undefined> {
  const [runner] = await runtime.db
    .select({ id: workspaceRunners.id })
    .from(workspaceRunners)
    .where(and(eq(workspaceRunners.workspaceId, workspaceId), eq(workspaceRunners.name, model)));
  if (runner !== undefined) {
    return runner.id;
  }
  return model === DEFAULT_RUNNER_MODEL ? null : undefined;
}

/**
 * The newest run of a task.
 *
 * @param runtime - The runtime.
 * @param taskId - The task.
 * @returns Its id, error and usage, or undefined before any run.
 */
async function lastRun(runtime: TaskRuntime, taskId: string) {
  const [run] = await runtime.db
    .select({ id: runs.id, error: runs.error, usage: runs.usage })
    .from(runs)
    .where(eq(runs.taskId, taskId))
    .orderBy(desc(runs.startedAt))
    .limit(1);
  return run;
}

/**
 * The message of a refusal from the task service, for a caller outside GraphQL.
 *
 * @param error - What it threw.
 * @returns The message, or undefined for an error that isn't a refusal.
 */
function refusalOf(error: unknown): string | undefined {
  return error instanceof GraphQLError ? error.message : undefined;
}

/** The task tools' names. */
export const TaskTool = {
  Start: 'start_task',
  Get: 'get_task',
  Send: 'send_to_task',
} as const;

/** The task tools, as `/mcp` lists them. */
const TASK_TOOLS = [
  {
    name: TaskTool.Start,
    description:
      'Starts a task in this workspace: a worker picks it up and runs it. Returns its id at once; check on it with get_task.',
    inputSchema: {
      type: 'object',
      properties: {
        message: { type: 'string', description: 'What to do.' },
        title: { type: 'string', description: 'A short title. Made from the message when left out.' },
        runner: { type: 'string', description: "The runner's name. Left out, the workspace's default runner." },
      },
      required: ['message'],
    },
  },
  {
    name: TaskTool.Get,
    description:
      "A task's status and its last answer (or the question it asked). Status: queued, running, needs_you, idle, done, failed or cancelled.",
    inputSchema: {
      type: 'object',
      properties: { taskId: { type: 'string', description: 'The id start_task returned.' } },
      required: ['taskId'],
    },
  },
  {
    name: TaskTool.Send,
    description:
      'Sends a message to a task: steers it while it runs, or answers it and queues its next run when it is waiting.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'The task.' },
        text: { type: 'string', description: 'The message.' },
      },
      required: ['taskId', 'text'],
    },
  },
] as const;

/**
 * Reads a string argument.
 *
 * @param args - The tool's arguments.
 * @param name - The argument.
 * @returns Its value, or undefined when it is missing or not a string.
 */
function stringArg(args: unknown, name: string): string | undefined {
  if (typeof args !== 'object' || args === null || !(name in args)) {
    return undefined;
  }
  const value = (args as Record<string, unknown>)[name];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * A tool's answer as one text block.
 *
 * @param value - What to say: a string as it is, anything else as JSON.
 * @param [isError] - Whether it is a refusal.
 * @returns The answer.
 */
function said(value: unknown, isError = false): { content: Array<{ type: 'text'; text: string }>; isError?: boolean } {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return { content: [{ type: 'text', text }], ...(isError ? { isError } : {}) };
}

/**
 * Builds `/mcp`'s task tools: `start_task`, `get_task` and `send_to_task`.
 *
 * @param runtime - The runtime.
 * @returns The hook for the tools door.
 */
export function createTaskTools(runtime: TaskRuntime): ExtraTools {
  /**
   * Finds a task of the workspace.
   *
   * @param workspaceId - The workspace.
   * @param taskId - The task.
   * @returns It, or undefined.
   */
  const taskIn = async (workspaceId: string, taskId: string): Promise<Task | undefined> => {
    if (!isUuid(taskId)) {
      return undefined;
    }
    const [task] = await runtime.db
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, workspaceId)));
    return task;
  };

  const call: ExtraTools['call'] = async (workspaceSlug, name, args) => {
    const workspaceId = await workspaceIdOf(runtime, workspaceSlug);
    if (workspaceId === undefined) {
      return said(`There is no workspace "${workspaceSlug}".`, true);
    }
    if (name === TaskTool.Start) {
      const message = stringArg(args, 'message');
      if (message === undefined) {
        return said('start_task needs a message: what to do.', true);
      }
      const runnerName = stringArg(args, 'runner');
      const runnerId = runnerName === undefined ? null : await runnerOf(runtime, workspaceId, runnerName);
      if (runnerId === undefined) {
        return said(`The workspace has no runner "${runnerName}".`, true);
      }
      const task = await startTask(runtime, {
        workspace: workspaceSlug,
        message,
        title: stringArg(args, 'title'),
        runnerId,
      });
      return said({ taskId: task.id, title: task.title, status: task.status });
    }
    const taskId = stringArg(args, 'taskId');
    const task = taskId === undefined ? undefined : await taskIn(workspaceId, taskId);
    if (task === undefined) {
      return said(`The workspace has no task ${taskId ?? '(no taskId given)'}.`, true);
    }
    if (name === TaskTool.Get) {
      const answer = await lastAnswer(runtime.db, task.id);
      const run = await lastRun(runtime, task.id);
      return said({ taskId: task.id, title: task.title, status: task.status, answer, error: run?.error ?? null });
    }
    if (name === TaskTool.Send) {
      const text = stringArg(args, 'text');
      if (text === undefined) {
        return said('send_to_task needs the text to send.', true);
      }
      const sent = await sendToTask(runtime, task.id, text);
      return said({ taskId: sent.id, status: sent.status });
    }
    return said(`There is no tool "${name}" here.`, true);
  };

  return {
    list: async (workspaceSlug) =>
      (await workspaceIdOf(runtime, workspaceSlug)) === undefined ? [] : TASK_TOOLS.map((tool) => ({ ...tool })),
    call: async (workspaceSlug, name, args) => {
      try {
        return await call(workspaceSlug, name, args);
      } catch (error) {
        const refusal = refusalOf(error);
        if (refusal === undefined) {
          throw error;
        }
        return said(refusal, true);
      }
    },
  };
}
