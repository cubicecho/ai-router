import { ModelFailure, type OpenAiFailure, openAiErrorBody } from '@cubicecho/server-kit/http';
import { and, desc, eq } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { runs } from '../db/tables/runs.ts';
import { type Task, tasks } from '../db/tables/tasks.ts';
import { workspaceRunners } from '../db/tables/workspace-runners.ts';
import { workspaces } from '../db/tables/workspaces.ts';
import type { RunnerChat } from '../models/door.ts';
import { TASK_ID_HEADER } from '../models/relay.ts';
import { isUuid } from '../workers/uuid.ts';
import { lastAnswer, textOf } from './conversation.ts';
import { topics } from './live.ts';
import type { TaskRuntime } from './runtime.ts';
import { sendToTask, startTask } from './service.ts';
import { TaskStatus } from './vocabulary.ts';

// How tasks reach apps through a workspace's other doors: runners as models on /v1.

// The interface is the door's own: the models door's `RunnerChat`.
export type { RunnerChat } from '../models/door.ts';

/** The model name that means the workspace's default runner. */
export const DEFAULT_RUNNER_MODEL = 'agent';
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
 * Waits for a task to settle: to wait for a person, or to end.
 *
 * @param runtime - The runtime.
 * @param workspaceId - Its workspace.
 * @param act - Makes or moves the task; the wait hears from before it, so no change is missed.
 * @param signal - The client leaving.
 * @returns The task as it settled, or why the wait ended without it.
 */
async function actAndWait(
  runtime: TaskRuntime,
  workspaceId: string,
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
  const stopHearing = runtime.live.listen(topics.tasksOf(workspaceId), hear);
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
    listRunnerModels: async (workspaceSlug) => {
      const workspaceId = await workspaceIdOf(runtime, workspaceSlug);
      if (workspaceId === undefined) {
        return [];
      }
      const rows = await runtime.db
        .select({ name: workspaceRunners.name })
        .from(workspaceRunners)
        .where(eq(workspaceRunners.workspaceId, workspaceId))
        .orderBy(workspaceRunners.name);
      const names = rows.map((row) => row.name);
      return [DEFAULT_RUNNER_MODEL, ...names.filter((name) => name !== DEFAULT_RUNNER_MODEL)].map((id) => ({ id }));
    },
    complete: async ({ workspaceSlug, model, taskId, body, signal }) => {
      const workspaceId = await workspaceIdOf(runtime, workspaceSlug);
      if (workspaceId === undefined) {
        return undefined;
      }
      const runnerId = await runnerOf(runtime, workspaceId, model);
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
              .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, workspaceId)))
          : [];
        if (task === undefined) {
          return failed(ModelFailure.NotFound, `The workspace has no task ${taskId}.`);
        }
      }
      let result: { taskId: string; waited: Waited };
      try {
        result = await actAndWait(
          runtime,
          workspaceId,
          () =>
            taskId === null
              ? startTask(runtime, { workspace: workspaceSlug, message: text, runnerId })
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
