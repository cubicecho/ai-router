import { badInput, conflict, notFound } from '@cubicecho/server-kit/graphql';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { ChannelMessageType, type ChatMessage } from '../../protocol/worker.ts';
import type { Transaction } from '../db/client.ts';
import { runs } from '../db/tables/runs.ts';
import { type Task, tasks } from '../db/tables/tasks.ts';
import { workspaceRunners } from '../db/tables/workspace-runners.ts';
import { workspaces } from '../db/tables/workspaces.ts';
import { RunStatus } from '../runs/vocabulary.ts';
import { appendMessages, textOf } from './conversation.ts';
import { publishTask, type TaskRuntime } from './runtime.ts';
import { sessionRunOf } from './session.ts';
import { MessageRole, TaskStatus } from './vocabulary.ts';
import { wakeWorkers } from './wake.ts';

// What people and apps do to tasks. Each change is published on the live bus once it has committed, and a task that
// becomes `queued` wakes the workers that may take it.

/** What starting a task takes. */
export interface StartTaskInput {
  /** The workspace's slug. */
  workspace: string;
  /** The first message: what to do. */
  message: string;
  /** Made from the message when left out. */
  title?: string | null;
  /** One of the workspace's runners. Left out, the workspace's default runs it. */
  runnerId?: string | null;
}

/** What starting a task from a conversation takes: an app's chat request, its system messages taken out. */
export interface StartConversationInput {
  /** The workspace's slug. */
  workspace: string;
  /** The conversation so far, in order. The last is a user message with text: what to do now. */
  messages: readonly ChatMessage[];
  /** The caller's prompt, which every run puts before the conversation. Null or left out for none. */
  systemPrompt?: string | null;
  /** Made from the last message when left out. */
  title?: string | null;
  /** One of the workspace's runners. Left out, the workspace's default runs it. */
  runnerId?: string | null;
}

/** The statuses a task may be stopped in. */
const STOPPABLE: readonly TaskStatus[] = [TaskStatus.Queued, TaskStatus.Running];
/** The statuses a task may be retried from. */
const RETRYABLE: readonly TaskStatus[] = [TaskStatus.Failed, TaskStatus.Cancelled];

/**
 * A title from a task's first message: its first line, cut to the longest title.
 *
 * @param message - The message.
 * @param length - The longest title.
 * @returns The title.
 */
export function titleFrom(message: string, length: number): string {
  const line = message.trim().split('\n')[0]?.trim() ?? '';
  if (line === '') {
    return 'Untitled task';
  }
  return line.length <= length ? line : `${line.slice(0, length - 1).trimEnd()}…`;
}

/**
 * Locks a task.
 *
 * @param tx - The transaction.
 * @param taskId - The task.
 * @returns It.
 * @throws NOT_FOUND when there is no such task.
 */
async function lockTask(tx: Transaction, taskId: string): Promise<Task> {
  const [task] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).for('update');
  if (task === undefined) {
    throw notFound('Task not found.');
  }
  return task;
}

/**
 * Sets a task's status.
 *
 * @param tx - The transaction that locked it.
 * @param taskId - The task.
 * @param status - Its new status.
 * @returns It, changed.
 */
async function setStatus(tx: Transaction, taskId: string, status: TaskStatus): Promise<Task> {
  const [task] = await tx.update(tasks).set({ status, updatedAt: new Date() }).where(eq(tasks.id, taskId)).returning();
  if (task === undefined) {
    throw notFound('Task not found.');
  }
  return task;
}

/**
 * Publishes a task that changed, and wakes the workers when it is queued: the one holding its Claude Code session
 * first.
 *
 * @param runtime - The runtime.
 * @param task - The task as it is now.
 * @returns The task.
 */
async function changed(runtime: TaskRuntime, task: Task): Promise<Task> {
  publishTask(runtime, task);
  if (task.status === TaskStatus.Queued) {
    const session = await sessionRunOf(runtime.db, task.id);
    await wakeWorkers(runtime, task.workspaceId, session?.workerId ?? null);
  }
  return task;
}

/** A finished `claude` run whose Claude Code its worker may still keep open, to release when its task ends. */
interface Release {
  workerId: string;
  runId: string;
}

/**
 * Finds the Claude Code a task's worker may keep open after its latest `claude` run.
 *
 * @param tx - The transaction that locked the task.
 * @param taskId - The task.
 * @returns The run and its worker, or undefined when the run is still going (a cancel stops it) or there is none.
 */
async function keptSession(tx: Transaction, taskId: string): Promise<Release | undefined> {
  const session = await sessionRunOf(tx, taskId);
  if (session === undefined || session.endedAt === null || session.workerId === null) {
    return undefined;
  }
  return { workerId: session.workerId, runId: session.runId };
}

/**
 * Tells workers what a task's end means for them, once it has committed: stop its running run, and stop the Claude
 * Code kept open after its last `claude` run. An offline worker is told nothing; it stops a kept Claude Code itself
 * once it has waited long enough.
 *
 * @param runtime - The runtime.
 * @param cancel - The run to stop.
 * @param release - The finished run whose Claude Code to stop.
 */
function tellWorkers(runtime: TaskRuntime, cancel: Release | undefined, release: Release | undefined): void {
  if (cancel !== undefined) {
    runtime.workers.send(cancel.workerId, { type: ChannelMessageType.Cancel, runId: cancel.runId });
  }
  if (release !== undefined) {
    runtime.workers.send(release.workerId, { type: ChannelMessageType.Release, runId: release.runId });
  }
}

/**
 * Cancels a task's open run, if it has one that is running: marks it `cancelled` and tells its worker to stop it.
 * The run stays open (`ended_at` null) until the worker's finish, or its worker going away, ends it.
 *
 * @param tx - The transaction that locked the task.
 * @param taskId - The task.
 * @returns The worker to tell, once the transaction has committed, and the run.
 */
async function cancelRun(tx: Transaction, taskId: string): Promise<{ workerId: string; runId: string } | undefined> {
  const [run] = await tx
    .update(runs)
    .set({ status: RunStatus.Cancelled })
    .where(and(eq(runs.taskId, taskId), eq(runs.status, RunStatus.Running), isNull(runs.endedAt)))
    .returning({ id: runs.id, workerId: runs.workerId });
  return run?.workerId == null ? undefined : { workerId: run.workerId, runId: run.id };
}

/**
 * Starts a task: queued, with its first message.
 *
 * @param runtime - The runtime.
 * @param input - The workspace, the message, and an optional title and runner.
 * @returns The task.
 * @throws NOT_FOUND for an unknown workspace; BAD_USER_INPUT for an empty message or a runner of another workspace.
 */
export async function startTask(runtime: TaskRuntime, input: StartTaskInput): Promise<Task> {
  if (input.message.trim() === '') {
    throw badInput('A task needs a message: what to do.');
  }
  const { message, ...rest } = input;
  return startConversation(runtime, { ...rest, messages: [{ role: MessageRole.User, content: message }] });
}

/**
 * The text of a conversation's last message, when it is a user message with text.
 *
 * @param messages - The conversation.
 * @returns The text, or undefined when the conversation ends any other way.
 */
export function lastUserText(messages: readonly ChatMessage[]): string | undefined {
  const last = messages.at(-1);
  if (last?.role !== MessageRole.User) {
    return undefined;
  }
  const text = textOf(last.content);
  return text.trim() === '' ? undefined : text;
}

/**
 * Starts a task from a conversation an app already had: queued, with its messages in order and the caller's prompt.
 *
 * @param runtime - The runtime.
 * @param input - The workspace, the conversation, and an optional prompt, title and runner.
 * @returns The task.
 * @throws NOT_FOUND for an unknown workspace; BAD_USER_INPUT for a conversation that doesn't end in a user message
 * with text, or a runner of another workspace.
 */
export async function startConversation(runtime: TaskRuntime, input: StartConversationInput): Promise<Task> {
  const ask = lastUserText(input.messages);
  if (ask === undefined) {
    throw badInput("A task's conversation ends with a user message with text: what to do.");
  }
  const task = await runtime.db.transaction(async (tx) => {
    const [workspace] = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.slug, input.workspace));
    if (workspace === undefined) {
      throw notFound(`There is no workspace "${input.workspace}".`);
    }
    const runnerId = input.runnerId ?? null;
    if (runnerId !== null) {
      const [runner] = await tx
        .select({ id: workspaceRunners.id })
        .from(workspaceRunners)
        .where(and(eq(workspaceRunners.id, runnerId), eq(workspaceRunners.workspaceId, workspace.id)));
      if (runner === undefined) {
        throw badInput("That runner is not one of the workspace's.");
      }
    }
    const title = input.title?.trim() || titleFrom(ask, runtime.taskSettings.titleLength);
    const systemPrompt = input.systemPrompt?.trim() || null;
    const [made] = await tx
      .insert(tasks)
      .values({ workspaceId: workspace.id, title, runnerId, systemPrompt, status: TaskStatus.Queued })
      .returning();
    if (made === undefined) {
      throw new Error('Starting a task wrote nothing.');
    }
    await appendMessages(tx, made.id, input.messages, null);
    return made;
  });
  return changed(runtime, task);
}

/**
 * Sends a person's message to a task. A running task is steered: the text goes to its run's worker, and comes back
 * in the run's finish as one of the messages it added. Any other task keeps the message and is queued, so its next
 * run picks the conversation up.
 *
 * @param runtime - The runtime.
 * @param taskId - The task.
 * @param text - The message.
 * @returns The task.
 * @throws NOT_FOUND for an unknown task; BAD_USER_INPUT for an empty message; CONFLICT when a running task's worker
 * is offline, so the steering can't reach it.
 */
export async function sendToTask(runtime: TaskRuntime, taskId: string, text: string): Promise<Task> {
  if (text.trim() === '') {
    throw badInput('The message is empty.');
  }
  const result = await runtime.db.transaction(async (tx) => {
    const task = await lockTask(tx, taskId);
    if (task.status === TaskStatus.Running) {
      const [run] = await tx
        .select({ id: runs.id, workerId: runs.workerId })
        .from(runs)
        .where(and(eq(runs.taskId, taskId), eq(runs.status, RunStatus.Running), isNull(runs.endedAt)))
        .orderBy(desc(runs.startedAt))
        .limit(1);
      return { task, steer: run };
    }
    await appendMessages(tx, taskId, [{ role: 'user', content: text }], null);
    return { task: task.status === TaskStatus.Queued ? task : await setStatus(tx, taskId, TaskStatus.Queued) };
  });
  if (result.steer === undefined) {
    return result.task.status === TaskStatus.Queued ? changed(runtime, result.task) : result.task;
  }
  const { id: runId, workerId } = result.steer;
  const isSent = workerId !== null && runtime.workers.send(workerId, { type: ChannelMessageType.Input, runId, text });
  if (!isSent) {
    throw conflict("The task's worker is offline, so the message can't reach its run. Try again once it is back.");
  }
  return result.task;
}

/**
 * Stops a queued or running task: it is `cancelled`, a running run's worker is told to stop it, and a Claude Code kept
 * open after its last run is released.
 *
 * @param runtime - The runtime.
 * @param taskId - The task.
 * @returns The task.
 * @throws NOT_FOUND for an unknown task; BAD_USER_INPUT for a task that is neither queued nor running.
 */
export async function stopTask(runtime: TaskRuntime, taskId: string): Promise<Task> {
  const { task, cancel, release } = await runtime.db.transaction(async (tx) => {
    const locked = await lockTask(tx, taskId);
    if (!STOPPABLE.includes(locked.status)) {
      throw badInput(`Only a queued or running task can be stopped; this one is ${locked.status}.`);
    }
    const cancelled = await cancelRun(tx, taskId);
    const kept = await keptSession(tx, taskId);
    return { task: await setStatus(tx, taskId, TaskStatus.Cancelled), cancel: cancelled, release: kept };
  });
  tellWorkers(runtime, cancel, release);
  return changed(runtime, task);
}

/**
 * Closes a task: it is `done`. A running run is stopped first, and a Claude Code kept open after its last run is
 * released. A new message reopens it.
 *
 * @param runtime - The runtime.
 * @param taskId - The task.
 * @returns The task.
 * @throws NOT_FOUND for an unknown task.
 */
export async function closeTask(runtime: TaskRuntime, taskId: string): Promise<Task> {
  const { task, cancel, release } = await runtime.db.transaction(async (tx) => {
    await lockTask(tx, taskId);
    const cancelled = await cancelRun(tx, taskId);
    const kept = await keptSession(tx, taskId);
    return { task: await setStatus(tx, taskId, TaskStatus.Done), cancel: cancelled, release: kept };
  });
  tellWorkers(runtime, cancel, release);
  return changed(runtime, task);
}

/**
 * Queues a failed or cancelled task again.
 *
 * @param runtime - The runtime.
 * @param taskId - The task.
 * @returns The task.
 * @throws NOT_FOUND for an unknown task; BAD_USER_INPUT for a task that is neither failed nor cancelled.
 */
export async function retryTask(runtime: TaskRuntime, taskId: string): Promise<Task> {
  const task = await runtime.db.transaction(async (tx) => {
    const locked = await lockTask(tx, taskId);
    if (!RETRYABLE.includes(locked.status)) {
      throw badInput(`Only a failed or cancelled task can be retried; this one is ${locked.status}.`);
    }
    return setStatus(tx, taskId, TaskStatus.Queued);
  });
  return changed(runtime, task);
}

/** What starting a task with the caller's prompt takes, its workspace and runner already found. */
export interface StartPromptedTaskInput {
  workspaceId: string;
  /** One of the workspace's runners, or null for its default. */
  runnerId: string | null;
  /** The caller's prompt, put before the conversation. Null for none. */
  systemPrompt: string | null;
  /** The first message: what to do. */
  message: string;
}

/**
 * Starts a task with the caller's prompt, as root `/mcp`'s `run_agent` makes one: queued, with its first message and
 * its `system_prompt` written together, so no worker claims it without the prompt.
 *
 * @param runtime - The runtime.
 * @param input - The workspace, the runner, the prompt and the message.
 * @returns The task.
 * @throws BAD_USER_INPUT for an empty message.
 */
export async function startPromptedTask(runtime: TaskRuntime, input: StartPromptedTaskInput): Promise<Task> {
  if (input.message.trim() === '') {
    throw badInput('A task needs a message: what to do.');
  }
  const task = await runtime.db.transaction(async (tx) => {
    const [made] = await tx
      .insert(tasks)
      .values({
        workspaceId: input.workspaceId,
        title: titleFrom(input.message, runtime.taskSettings.titleLength),
        runnerId: input.runnerId,
        systemPrompt: input.systemPrompt,
        status: TaskStatus.Queued,
      })
      .returning();
    if (made === undefined) {
      throw new Error('Starting a task wrote nothing.');
    }
    await appendMessages(tx, made.id, [{ role: 'user', content: input.message }], null);
    return made;
  });
  return changed(runtime, task);
}
