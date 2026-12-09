import { ModelFailure, type OpenAiFailure, openAiErrorBody } from '@cubicecho/server-kit/http';
import { and, desc, eq } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { runs } from '../db/tables/runs.ts';
import { spaceRunners } from '../db/tables/space-runners.ts';
import { spaces } from '../db/tables/spaces.ts';
import { type Task, tasks } from '../db/tables/tasks.ts';
import { isUuid } from '../workers/uuid.ts';
import { lastAnswer, textOf } from './conversation.ts';
import { topics } from './live.ts';
import type { TaskRuntime } from './runtime.ts';
import { sendToTask, startTask } from './service.ts';
import { TaskStatus } from './vocabulary.ts';

// How tasks reach apps through a space's other doors: runners as models on /v1, and task tools on /mcp.

// The two interfaces below are the contract's (`_agents/design/round-2-contracts.md`). The models and tools doors
// define the same shapes in `server/models/door.ts` and `server/tools/door.ts`; once they are merged, these import
// theirs instead.

/** The runners a space offers as models on `/v1`, and chat completions that run them as tasks. */
export interface RunnerChat {
  /** The runners a space offers as models on /v1/models: `{ id, ownedBy: 'ai-router' }`. */
  listRunnerModels(spaceSlug: string): Promise<Array<{ id: string }>>;
  /**
   * Answers a chat completion whose `model` is a runner name or `agent`: makes or continues a task (taskId from
   * `X-Task-Id`), waits for its run, and returns an OpenAI chat completion (non-streamed) or a stream of chunks.
   * Returns undefined when `model` names no runner, so the door answers 404 model_not_found.
   */
  complete(input: {
    spaceSlug: string;
    model: string;
    taskId: string | null;
    body: unknown;
    signal: AbortSignal;
  }): Promise<Response | undefined>;
}

/** Tools added to every space's `/mcp` beside its servers' tools. */
export interface ExtraTools {
  /** Tools added to every space's /mcp beside its servers' tools, e.g. start_task. Names must not contain `__`. */
  list(spaceSlug: string): Promise<Array<{ name: string; description: string; inputSchema: object }>>;
  call(
    spaceSlug: string,
    name: string,
    args: unknown,
  ): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }>;
}

/** The model name that means the space's default runner. */
export const DEFAULT_RUNNER_MODEL = 'agent';
/** The response header that names the task a completion ran as. */
export const TASK_ID_HEADER = 'x-task-id';
/** Who `/v1/models` says owns a runner. */
export const RUNNER_OWNER = 'ai-router';

/** The statuses a task waits in for a person or has ended in: a completion answers once its task reaches one. */
const SETTLED: ReadonlySet<TaskStatus> = new Set([
  TaskStatus.Idle,
  TaskStatus.NeedsYou,
  TaskStatus.Done,
  TaskStatus.Failed,
  TaskStatus.Cancelled,
]);
/** The statuses whose last assistant message is the answer. */
const ANSWERED: ReadonlySet<TaskStatus> = new Set([TaskStatus.Idle, TaskStatus.NeedsYou]);
/** What a client that left gets, though nobody reads it. */
const CLIENT_CLOSED = 499;
/** Milliseconds in a second, for `created`. */
const MS_PER_SECOND = 1000;

/** How a task waited on ended. */
type Waited = { task: Task } | { timedOut: true } | { aborted: true };

/**
 * Answers an OpenAI error.
 *
 * @param failure - What went wrong.
 * @param message - What the caller is told.
 * @param [taskId] - The task, when there is one, in `x-task-id`.
 * @returns The response.
 */
function failed(failure: OpenAiFailure, message: string, taskId?: string): Response {
  return Response.json(openAiErrorBody(failure, message), {
    status: failure.status,
    headers: taskId === undefined ? {} : { [TASK_ID_HEADER]: taskId },
  });
}

/**
 * The text of a chat request's last user message.
 *
 * @param body - The request body.
 * @returns The text, or undefined when there is none.
 */
function lastUserText(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || !('messages' in body) || !Array.isArray(body.messages)) {
    return undefined;
  }
  const user = body.messages.findLast(
    (message: unknown) =>
      typeof message === 'object' && message !== null && 'role' in message && message.role === 'user',
  ) as { content?: unknown } | undefined;
  const text = user === undefined ? '' : textOf(user.content);
  return text.trim() === '' ? undefined : text;
}

/**
 * Whether the request asked for a stream.
 *
 * @param body - The request body.
 * @returns True for `stream: true`.
 */
function isStreamed(body: unknown): boolean {
  return typeof body === 'object' && body !== null && 'stream' in body && body.stream === true;
}

/**
 * Finds a space by slug.
 *
 * @param runtime - The runtime.
 * @param slug - The slug.
 * @returns Its id, or undefined.
 */
async function spaceIdOf(runtime: TaskRuntime, slug: string): Promise<string | undefined> {
  const [space] = await runtime.db.select({ id: spaces.id }).from(spaces).where(eq(spaces.slug, slug));
  return space?.id;
}

/**
 * Finds the runner a `model` names in a space.
 *
 * @param runtime - The runtime.
 * @param spaceId - The space.
 * @param model - A runner's name, or `agent` for the default. A runner named `agent` wins over the default.
 * @returns The runner's id, null for the space's default, or undefined when it names none.
 */
async function runnerOf(runtime: TaskRuntime, spaceId: string, model: string): Promise<string | null | undefined> {
  const [runner] = await runtime.db
    .select({ id: spaceRunners.id })
    .from(spaceRunners)
    .where(and(eq(spaceRunners.spaceId, spaceId), eq(spaceRunners.name, model)));
  if (runner !== undefined) {
    return runner.id;
  }
  return model === DEFAULT_RUNNER_MODEL ? null : undefined;
}

/**
 * Waits for a task to settle: to wait for a person, or to end.
 *
 * @param runtime - The runtime.
 * @param spaceId - Its space.
 * @param act - Makes or moves the task; the wait hears from before it, so no change is missed.
 * @param signal - The client leaving.
 * @returns The task as it settled, or why the wait ended without it.
 */
async function actAndWait(
  runtime: TaskRuntime,
  spaceId: string,
  act: () => Promise<Task>,
  signal: AbortSignal,
): Promise<{ taskId: string; waited: Waited }> {
  let taskId: string | undefined;
  let settle: (waited: Waited) => void = () => undefined;
  const settled = new Promise<Waited>((resolve) => {
    settle = resolve;
  });
  const seen: Task[] = [];
  const hear = (task: Task): void => {
    if (taskId === undefined) {
      seen.push(task);
    } else if (task.id === taskId && SETTLED.has(task.status)) {
      settle({ task });
    }
  };
  const stopHearing = runtime.live.listen(topics.tasksOf(spaceId), hear);
  const timer = setTimeout(() => settle({ timedOut: true }), runtime.taskSettings.chatTimeoutMs);
  const onAbort = (): void => settle({ aborted: true });
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    const acted = await act();
    taskId = acted.id;
    for (const task of seen.splice(0)) {
      hear(task);
    }
    return { taskId: acted.id, waited: await settled };
  } finally {
    stopHearing();
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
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
 * Builds the answer to a completion whose task has settled.
 *
 * @param runtime - The runtime.
 * @param task - The task.
 * @param model - The model the request named.
 * @param stream - Whether to answer as a stream.
 * @returns The response.
 */
async function answerOf(runtime: TaskRuntime, task: Task, model: string, stream: boolean): Promise<Response> {
  const run = await lastRun(runtime, task.id);
  if (!ANSWERED.has(task.status)) {
    const why = run?.error == null ? '' : `: ${run.error}`;
    return failed(ModelFailure.UpstreamFailed, `The task ended ${task.status}${why}.`, task.id);
  }
  const content = (await lastAnswer(runtime.db, task.id)) ?? '';
  const id = `chatcmpl-${run?.id ?? task.id}`;
  const created = Math.floor(Date.now() / MS_PER_SECOND);
  const headers = { [TASK_ID_HEADER]: task.id };
  const usage = run?.usage;
  if (stream) {
    const chunk = {
      id,
      object: 'chat.completion.chunk',
      created,
      model,
      choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }],
    };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
      headers: { ...headers, 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
    });
  }
  return Response.json(
    {
      id,
      object: 'chat.completion',
      created,
      model,
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      ...(usage == null
        ? {}
        : {
            usage: {
              prompt_tokens: usage.promptTokens ?? 0,
              completion_tokens: usage.completionTokens ?? 0,
              total_tokens: usage.totalTokens ?? 0,
            },
          }),
    },
    { headers },
  );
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

/**
 * Builds `/v1`'s runner chat over the tasks: runners are models, and a completion is a task's turn.
 *
 * @param runtime - The runtime.
 * @returns The hook for the models door.
 *
 * @remarks
 * A completion with no `X-Task-Id` starts a task with the request's last user message (earlier messages are not
 * carried over: the task keeps its own conversation); with one, the message continues that task, or steers it if it
 * is running. The answer is the task's last assistant message once the run ends. A wait past the chat timeout answers
 * 504, and the task goes on.
 */
export function createRunnerChat(runtime: TaskRuntime): RunnerChat {
  return {
    listRunnerModels: async (spaceSlug) => {
      const spaceId = await spaceIdOf(runtime, spaceSlug);
      if (spaceId === undefined) {
        return [];
      }
      const rows = await runtime.db
        .select({ name: spaceRunners.name })
        .from(spaceRunners)
        .where(eq(spaceRunners.spaceId, spaceId))
        .orderBy(spaceRunners.name);
      const names = rows.map((row) => row.name);
      return [DEFAULT_RUNNER_MODEL, ...names.filter((name) => name !== DEFAULT_RUNNER_MODEL)].map((id) => ({ id }));
    },
    complete: async ({ spaceSlug, model, taskId, body, signal }) => {
      const spaceId = await spaceIdOf(runtime, spaceSlug);
      if (spaceId === undefined) {
        return undefined;
      }
      const runnerId = await runnerOf(runtime, spaceId, model);
      if (runnerId === undefined) {
        return undefined;
      }
      const text = lastUserText(body);
      if (text === undefined) {
        return failed(ModelFailure.BadRequest, 'A runner needs a user message with text: what to do.');
      }
      if (taskId !== null) {
        const [task] = isUuid(taskId)
          ? await runtime.db
              .select({ id: tasks.id })
              .from(tasks)
              .where(and(eq(tasks.id, taskId), eq(tasks.spaceId, spaceId)))
          : [];
        if (task === undefined) {
          return failed(ModelFailure.NotFound, `The space has no task ${taskId}.`);
        }
      }
      let result: { taskId: string; waited: Waited };
      try {
        result = await actAndWait(
          runtime,
          spaceId,
          () =>
            taskId === null
              ? startTask(runtime, { space: spaceSlug, message: text, runnerId })
              : sendToTask(runtime, taskId, text),
          signal,
        );
      } catch (error) {
        const refusal = refusalOf(error);
        if (refusal === undefined) {
          throw error;
        }
        return failed(ModelFailure.BadRequest, refusal, taskId ?? undefined);
      }
      const { waited } = result;
      if ('aborted' in waited) {
        return new Response(null, { status: CLIENT_CLOSED, headers: { [TASK_ID_HEADER]: result.taskId } });
      }
      if ('timedOut' in waited) {
        const message = `The task did not answer in time. It goes on: send X-Task-Id: ${result.taskId} to continue it.`;
        return failed(ModelFailure.UpstreamTimeout, message, result.taskId);
      }
      return answerOf(runtime, waited.task, model, isStreamed(body));
    },
  };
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
      'Starts a task in this space: a worker picks it up and runs it. Returns its id at once; check on it with get_task.',
    inputSchema: {
      type: 'object',
      properties: {
        message: { type: 'string', description: 'What to do.' },
        title: { type: 'string', description: 'A short title. Made from the message when left out.' },
        runner: { type: 'string', description: "The runner's name. Left out, the space's default runner." },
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
   * Finds a task of the space.
   *
   * @param spaceId - The space.
   * @param taskId - The task.
   * @returns It, or undefined.
   */
  const taskIn = async (spaceId: string, taskId: string): Promise<Task | undefined> => {
    if (!isUuid(taskId)) {
      return undefined;
    }
    const [task] = await runtime.db
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, taskId), eq(tasks.spaceId, spaceId)));
    return task;
  };

  const call: ExtraTools['call'] = async (spaceSlug, name, args) => {
    const spaceId = await spaceIdOf(runtime, spaceSlug);
    if (spaceId === undefined) {
      return said(`There is no space "${spaceSlug}".`, true);
    }
    if (name === TaskTool.Start) {
      const message = stringArg(args, 'message');
      if (message === undefined) {
        return said('start_task needs a message: what to do.', true);
      }
      const runnerName = stringArg(args, 'runner');
      const runnerId = runnerName === undefined ? null : await runnerOf(runtime, spaceId, runnerName);
      if (runnerId === undefined) {
        return said(`The space has no runner "${runnerName}".`, true);
      }
      const task = await startTask(runtime, { space: spaceSlug, message, title: stringArg(args, 'title'), runnerId });
      return said({ taskId: task.id, title: task.title, status: task.status });
    }
    const taskId = stringArg(args, 'taskId');
    const task = taskId === undefined ? undefined : await taskIn(spaceId, taskId);
    if (task === undefined) {
      return said(`The space has no task ${taskId ?? '(no taskId given)'}.`, true);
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
    list: async (spaceSlug) =>
      (await spaceIdOf(runtime, spaceSlug)) === undefined ? [] : TASK_TOOLS.map((tool) => ({ ...tool })),
    call: async (spaceSlug, name, args) => {
      try {
        return await call(spaceSlug, name, args);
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
