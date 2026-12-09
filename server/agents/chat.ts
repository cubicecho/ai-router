import { ErrorCode } from '@cubicecho/server-kit/graphql';
import { HttpStatus, OpenAiErrorType, type OpenAiFailure, openAiErrorBody } from '@cubicecho/server-kit/http';
import { and, eq, max } from 'drizzle-orm';
import type { Response } from 'express';
import { GraphQLError } from 'graphql';
import type { ChatMessage } from '../../protocol/worker.ts';
import { runEvents } from '../db/tables/run-events.ts';
import { type Task, tasks } from '../db/tables/tasks.ts';
import { AGENTS_DOOR_DEFAULTS } from '../defaults.ts';
import { openEventStream } from '../http/event-stream.ts';
import { DoorFailure, refuse } from '../models/failures.ts';
import { lastAnswer, textOf } from '../tasks/conversation.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
import { lastUserText, sendToTask, startConversation } from '../tasks/service.ts';
import { MessageRole, TaskStatus } from '../tasks/vocabulary.ts';
import { isUuid } from '../workers/uuid.ts';
import {
  type AnswerHead,
  answerHead,
  answerLines,
  chatCompletion,
  eventLine,
  STREAM_DONE,
  streamLine,
} from './answer.ts';
import type { Agent } from './catalogue.ts';
import { FollowEnd, type FollowOptions, FollowUntil, followTask, latestRunOf } from './follow.ts';

// A chat call to an agent: a task made from the conversation, or the next message of one, and its run followed until
// the task settles. The stream carries each run event as it is stored, then the answer.

/** The header a call names the task it continues in, and an answer the task that answers it. */
export const TASK_ID_HEADER = 'x-task-id';
/** The header an answer names the run in, once a worker has claimed it. */
export const RUN_ID_HEADER = 'x-run-id';

/** What the door refuses, in OpenAI's words: the models door's failures, and a task that can't take a message now. */
export const AgentFailure = {
  ...DoorFailure,
  Conflict: { status: HttpStatus.Conflict, type: OpenAiErrorType.InvalidRequest, code: 'conflict' },
} as const satisfies Record<string, OpenAiFailure>;

/** The roles that say how to behave rather than what was said: they become the task's prompt. */
const PROMPT_ROLES: ReadonlySet<string> = new Set([MessageRole.System, 'developer']);
/** The statuses whose last assistant message is the answer. */
const ANSWERED: ReadonlySet<TaskStatus> = new Set([TaskStatus.Idle, TaskStatus.NeedsYou]);

/** A chat call, as the door read it. */
export interface ChatCall {
  agent: Agent;
  /** The agent's name, as the call sent it: every chunk's `model`. */
  model: string;
  messages: readonly ChatMessage[];
  isStream: boolean;
  /** `X-Task-Id`, when the call continues a task. */
  taskId: string | undefined;
}

/** The task a call made or moved, and where its follow starts. */
interface Moved {
  task: Task;
  follow: Pick<FollowOptions, 'from' | 'skipRunId'>;
}

/** A refusal before anything was made or moved. */
interface Refusal {
  failure: OpenAiFailure;
  message: string;
  param?: string;
}

/**
 * Tells a refusal from what was made.
 *
 * @param value - Either.
 * @returns True for a refusal.
 */
function isRefusal(value: Moved | Refusal): value is Refusal {
  return 'failure' in value;
}

/**
 * The OpenAI failure for a refusal the task service threw.
 *
 * @param error - What it threw.
 * @returns The refusal, or undefined for an error that isn't one.
 */
export function refusalOf(error: unknown): Refusal | undefined {
  if (!(error instanceof GraphQLError)) {
    return undefined;
  }
  const code = error.extensions.code;
  if (code === ErrorCode.NotFound) {
    return { failure: AgentFailure.NotFound, message: error.message };
  }
  const failure = code === ErrorCode.Conflict ? AgentFailure.Conflict : AgentFailure.BadRequest;
  return { failure, message: error.message };
}

/**
 * Splits a request's messages into the caller's prompt and the conversation.
 *
 * @param messages - The request's messages, in order.
 * @returns The system messages' text joined, or null for none, and the other messages in order.
 */
export function splitPrompt(messages: readonly ChatMessage[]): {
  systemPrompt: string | null;
  conversation: ChatMessage[];
} {
  const prompts = messages.filter((message) => PROMPT_ROLES.has(message.role));
  const conversation = messages.filter((message) => !PROMPT_ROLES.has(message.role));
  const joined = prompts
    .map((message) => textOf(message.content).trim())
    .filter((text) => text !== '')
    .join('\n\n');
  return { systemPrompt: joined === '' ? null : joined, conversation };
}

/**
 * Makes a task from a call's whole conversation, on the agent's runner.
 *
 * @param runtime - The runtime.
 * @param call - The call.
 * @returns The task, or a refusal.
 */
async function startFor(runtime: TaskRuntime, call: ChatCall): Promise<Moved | Refusal> {
  const { systemPrompt, conversation } = splitPrompt(call.messages);
  if (lastUserText(conversation) === undefined) {
    const message = 'A new task needs a conversation that ends with a user message with text: what to do.';
    return { failure: AgentFailure.BadRequest, message, param: 'messages' };
  }
  const task = await startConversation(runtime, {
    workspace: call.agent.workspaceSlug,
    messages: conversation,
    systemPrompt,
    runnerId: call.agent.runnerId,
  });
  return { task, follow: { skipRunId: null } };
}

/**
 * The newest run of a task, and the seq of its last stored event.
 *
 * @param runtime - The runtime.
 * @param taskId - The task.
 * @returns Both, or undefined before any run.
 */
async function latestRunAndSeq(runtime: TaskRuntime, taskId: string): Promise<{ id: string; seq: number } | undefined> {
  const run = await latestRunOf(runtime, taskId);
  if (run === undefined) {
    return undefined;
  }
  const [last] = await runtime.db
    .select({ seq: max(runEvents.seq) })
    .from(runEvents)
    .where(eq(runEvents.runId, run.id));
  return { id: run.id, seq: last?.seq ?? 0 };
}

/**
 * Sends a call's last user message to the task it names: the task's next message, or steering while it runs.
 *
 * @param runtime - The runtime.
 * @param call - The call.
 * @param taskId - The task it names.
 * @returns The task, or a refusal.
 */
async function continueFor(runtime: TaskRuntime, call: ChatCall, taskId: string): Promise<Moved | Refusal> {
  const [task] = isUuid(taskId)
    ? await runtime.db
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, call.agent.workspaceId)))
    : [];
  if (task === undefined) {
    const message = `The workspace "${call.agent.workspaceSlug}" has no task ${taskId}.`;
    return { failure: AgentFailure.NotFound, message };
  }
  const user = call.messages.findLast((message) => message.role === MessageRole.User);
  const text = user === undefined ? undefined : lastUserText([user]);
  if (text === undefined) {
    return {
      failure: AgentFailure.BadRequest,
      message: 'Continuing a task needs a user message with text.',
      param: 'messages',
    };
  }
  const before = await latestRunAndSeq(runtime, task.id);
  const sent = await sendToTask(runtime, task.id, text);
  if (sent.status !== TaskStatus.Running) {
    return { task: sent, follow: { skipRunId: before?.id ?? null } };
  }
  // Steered: follow the running run from what it had said when the message arrived.
  const running = await latestRunAndSeq(runtime, task.id);
  if (running === undefined) {
    return { task: sent, follow: { skipRunId: null } };
  }
  const afterSeq = running.id === before?.id ? before.seq : running.seq;
  return { task: sent, follow: { from: { runId: running.id, afterSeq } } };
}

/**
 * An abort signal that fires when the caller goes away before its answer is finished.
 *
 * @param response - The caller's response.
 * @returns The signal.
 */
export function callerGoneSignal(response: Response): AbortSignal {
  const gone = new AbortController();
  response.on('close', () => {
    if (!response.writableFinished) {
      gone.abort();
    }
  });
  return gone.signal;
}

/**
 * Answers a chat call: makes or moves its task, follows the run, and answers once the task settles.
 *
 * @param runtime - The runtime.
 * @param call - The call.
 * @param response - Where the answer goes, not started.
 *
 * @remarks
 * Hanging up stops nothing: the task goes on. The answer is the task's last assistant message, so a run that asked
 * something (`needs_you`) answers with its question.
 */
export async function answerChat(runtime: TaskRuntime, call: ChatCall, response: Response): Promise<void> {
  let moved: Moved | Refusal;
  try {
    moved = call.taskId === undefined ? await startFor(runtime, call) : await continueFor(runtime, call, call.taskId);
  } catch (error) {
    const refusal = refusalOf(error);
    if (refusal === undefined) {
      throw error;
    }
    moved = refusal;
  }
  if (isRefusal(moved)) {
    refuse(response, moved.failure, moved.message, moved.param);
    return;
  }
  const { task } = moved;
  response.setHeader(TASK_ID_HEADER, task.id);
  let head: AnswerHead | undefined;
  let isOpen = false;
  const openStream = (): void => {
    if (call.isStream && !isOpen) {
      isOpen = true;
      openEventStream(response, AGENTS_DOOR_DEFAULTS.heartbeatMs);
    }
  };

  const followed = await followTask(runtime, {
    ...moved.follow,
    taskId: task.id,
    workspaceId: task.workspaceId,
    until: FollowUntil.Task,
    timeoutMs: runtime.taskSettings.chatTimeoutMs,
    signal: callerGoneSignal(response),
    onRun: (runId) => {
      head = answerHead(runId, call.model);
      response.setHeader(RUN_ID_HEADER, runId);
      openStream();
    },
    onEvent: (event) => {
      if (isOpen && head !== undefined) {
        response.write(eventLine(event, head));
      }
    },
  });

  if (followed.end === FollowEnd.Left) {
    response.end();
    return;
  }
  /**
   * Answers a failure: OpenAI's error envelope, or on a stream an error chunk and `[DONE]`.
   *
   * @param failure - What went wrong.
   * @param message - What the caller is told.
   */
  const fail = (failure: OpenAiFailure, message: string): void => {
    if (!call.isStream) {
      refuse(response, failure, message);
      return;
    }
    openStream();
    response.end(`${streamLine(openAiErrorBody(failure, message))}${STREAM_DONE}`);
  };
  if (followed.end === FollowEnd.Gone) {
    fail(AgentFailure.NotFound, `The task ${task.id} was deleted.`);
    return;
  }
  if (followed.end === FollowEnd.TimedOut) {
    const message = `The task did not settle in time, and goes on. Follow it on GET /agents/tasks/${task.id}/events, or send X-Task-Id: ${task.id} with the next message.`;
    fail(AgentFailure.UpstreamTimeout, message);
    return;
  }
  const { task: settled, run } = followed;
  if (!ANSWERED.has(settled.status)) {
    const why = run?.error == null ? '' : `: ${run.error}`;
    fail(AgentFailure.UpstreamFailed, `The task ended ${settled.status}${why}.`);
    return;
  }
  const content = (await lastAnswer(runtime.db, settled.id)) ?? '';
  const answered = head ?? answerHead(settled.id, call.model);
  if (call.isStream) {
    openStream();
    response.end(answerLines(answered, content, run?.usage));
    return;
  }
  response.json(chatCompletion(answered, content, run?.usage));
}
