import { badInput } from '@cubicecho/server-kit/graphql';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { type Agent, findAgentTask } from '../agents/catalogue.ts';
import type { DB } from '../db/client.ts';
import { runs } from '../db/tables/runs.ts';
import { type Task, tasks } from '../db/tables/tasks.ts';
import { RunStatus } from '../runs/vocabulary.ts';
import { lastSeq } from '../tasks/conversation.ts';
import { topics } from '../tasks/live.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
import { closeTask, sendToTask, startConversation, stopTask } from '../tasks/service.ts';
import { MessageRole, TaskStatus } from '../tasks/vocabulary.ts';
import { anchorOf, type McpTaskView, readMcpTask, type TaskAnchor } from './mcp-task.ts';
import { McpTaskStatus } from './vocabulary.ts';

// What `run_agent` does to ai-router's tasks: make one, continue one, check on one, or stop one.

/** A new task for an agent, as `run_agent` takes it. */
export interface AgentMessage {
  /** What to do. */
  message: string;
  /** The caller's prompt, put before the conversation. */
  system?: string | undefined;
}

/** A task `run_agent` names, with the agent it runs as. */
export interface AgentTask {
  id: string;
  workspaceId: string;
  /** `<workspace>/<runner>`, or the bare `<workspace>` once its runner was taken off. */
  agent: string;
}

/** What a message to an existing task did. */
export interface Continued {
  anchor: TaskAnchor;
  /** True when the task was running and its run got the message; false when the task was queued again. */
  isSteered: boolean;
}

/** The task statuses a stop cancels; a task that asked something is closed instead. */
const STOPPABLE: ReadonlySet<TaskStatus> = new Set([TaskStatus.Queued, TaskStatus.Running]);

/**
 * Finds the task a `run_agent` call names.
 *
 * @param db - The database.
 * @param id - An ai-router task id, or an MCP task id `<task>.<n>`, which names its ai-router task.
 * @param [workspaceId] - Only a task of this workspace: the agent the call named.
 * @returns The task, or undefined when there is no such task (in that workspace).
 */
export async function findTask(db: DB, id: string, workspaceId?: string): Promise<AgentTask | undefined> {
  const task = await findAgentTask(db, anchorOf(id)?.taskId ?? id);
  const isElsewhere = workspaceId !== undefined && task?.workspaceId !== workspaceId;
  return isElsewhere ? undefined : task;
}

/**
 * Starts a task on an agent: a new task in its workspace on its runner, with `system` as the caller's prompt and
 * the message as its conversation.
 *
 * @param runtime - The runtime.
 * @param target - The agent.
 * @param input - The message and the prompt.
 * @returns Where the MCP task that follows it starts.
 * @throws BAD_USER_INPUT for an empty message.
 */
export async function giveMessage(runtime: TaskRuntime, target: Agent, input: AgentMessage): Promise<TaskAnchor> {
  if (input.message.trim() === '') {
    throw badInput('The message is empty: say what to do.');
  }
  const system = input.system?.trim() ?? '';
  const task = await startConversation(runtime, {
    workspace: target.workspaceSlug,
    runnerId: target.runnerId,
    systemPrompt: system === '' ? undefined : system,
    messages: [{ role: MessageRole.User, content: input.message }],
  });
  // A new task's conversation is the one message: the run handed it answers.
  return { taskId: task.id, handedFrom: 1 };
}

/**
 * The seq the latest run of a task was handed.
 *
 * @param db - The database.
 * @param taskId - The task.
 * @param [isRunning] - Only a run still running.
 * @returns The seq, or undefined when there is no such run.
 */
async function latestHandedSeq(db: DB, taskId: string, isRunning = false): Promise<number | undefined> {
  const [run] = await db
    .select({ handedSeq: runs.handedSeq })
    .from(runs)
    .where(
      and(
        eq(runs.taskId, taskId),
        isRunning ? and(eq(runs.status, RunStatus.Running), isNull(runs.endedAt)) : undefined,
      ),
    )
    .orderBy(desc(runs.startedAt), desc(runs.id))
    .limit(1);
  return run?.handedSeq;
}

/**
 * Continues a task with a message. A running task is steered, and its running run answers; any other task gets the
 * message and is queued, and the run that is handed it answers. A question is answered the same way.
 *
 * @param runtime - The runtime.
 * @param taskId - The task.
 * @param message - The message.
 * @returns Where its MCP task starts, and whether the task was steered.
 * @throws BAD_USER_INPUT for an empty message or a task whose runner was taken off; CONFLICT when a running task's
 * worker is offline.
 */
export async function continueTask(runtime: TaskRuntime, taskId: string, message: string): Promise<Continued> {
  if (message.trim() === '') {
    throw badInput('The message is empty: say what to do.');
  }
  const before = await lastSeq(runtime.db, taskId);
  const sent = await sendToTask(runtime, taskId, message);
  if (sent.status !== TaskStatus.Running) {
    return { anchor: { taskId, handedFrom: before + 1 }, isSteered: false };
  }
  const steered = await latestHandedSeq(runtime.db, taskId, true);
  return { anchor: { taskId, handedFrom: steered ?? before + 1 }, isSteered: true };
}

/**
 * Where the MCP task of a task's latest message starts: a queued task's next run is handed the whole conversation,
 * and any other task is followed from its latest run.
 *
 * @param runtime - The runtime.
 * @param task - The task as it is now.
 * @returns The anchor.
 */
async function latestAnchor(runtime: TaskRuntime, task: Pick<Task, 'id' | 'status'>): Promise<TaskAnchor> {
  const last = await lastSeq(runtime.db, task.id);
  const handed = task.status === TaskStatus.Queued ? undefined : await latestHandedSeq(runtime.db, task.id);
  return { taskId: task.id, handedFrom: handed ?? last };
}

/**
 * Whether an MCP task is still working.
 *
 * @param view - The task as read.
 * @returns True while it works.
 */
function isWorking(view: McpTaskView | undefined): boolean {
  return view !== undefined && view.state.status === McpTaskStatus.Working;
}

/**
 * Reads a task's latest MCP task: the one its latest message started.
 *
 * @param runtime - The runtime.
 * @param taskId - The task.
 * @returns The MCP task, or undefined when the task is gone.
 */
async function readLatest(runtime: TaskRuntime, taskId: string): Promise<McpTaskView | undefined> {
  const [task] = await runtime.db
    .select({ id: tasks.id, status: tasks.status })
    .from(tasks)
    .where(eq(tasks.id, taskId));
  return task === undefined ? undefined : readMcpTask(runtime.db, await latestAnchor(runtime, task));
}

/**
 * Checks on a task: answers at once when it has stopped working (an answer, a question, a failure, a stop), and
 * otherwise waits until it does or the wait runs out. The wait hears the workspace's task changes from before it
 * first reads, so none is missed.
 *
 * @param runtime - The runtime.
 * @param task - The task.
 * @param signal - The client leaving: the wait ends, the task goes on.
 * @param timeoutMs - How long to wait.
 * @returns The MCP task of its latest message as last read, or undefined when the task is gone.
 */
export async function checkTask(
  runtime: TaskRuntime,
  task: AgentTask,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<McpTaskView | undefined> {
  let isOver = false;
  let wake: () => void = () => undefined;
  const nextChange = (): Promise<void> =>
    new Promise((resolve) => {
      wake = resolve;
    });
  const end = (): void => {
    isOver = true;
    wake();
  };
  let changed = nextChange();
  const stopHearing = runtime.live.listen(topics.tasksOf(task.workspaceId), (heard) => {
    if (heard.id === task.id) {
      wake();
    }
  });
  const timer = setTimeout(end, timeoutMs);
  signal.addEventListener('abort', end, { once: true });
  try {
    let view = await readLatest(runtime, task.id);
    while (isWorking(view) && !isOver) {
      await changed;
      changed = nextChange();
      view = await readLatest(runtime, task.id);
    }
    return view;
  } finally {
    stopHearing();
    clearTimeout(timer);
    signal.removeEventListener('abort', end);
  }
}

/**
 * Stops a task: a queued or running one is cancelled (its run's worker is told to stop it), and one that asked
 * something is closed.
 *
 * @param runtime - The runtime.
 * @param taskId - The task.
 * @returns The task.
 * @throws NOT_FOUND for an unknown task; BAD_USER_INPUT for a task that has ended.
 */
export async function stopAgentTask(runtime: TaskRuntime, taskId: string): Promise<Task> {
  const [task] = await runtime.db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, taskId));
  if (task?.status === TaskStatus.NeedsYou) {
    return closeTask(runtime, taskId);
  }
  const hasEnded = task !== undefined && !STOPPABLE.has(task.status);
  if (hasEnded) {
    throw badInput(
      `Task ${taskId} has ended: it is ${task.status}. Only a working task, or one that asks something, can be stopped.`,
    );
  }
  return stopTask(runtime, taskId);
}
