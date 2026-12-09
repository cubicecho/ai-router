import { badInput, notFound } from '@cubicecho/server-kit/graphql';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Agent } from '../agents/catalogue.ts';
import { runs } from '../db/tables/runs.ts';
import { tasks } from '../db/tables/tasks.ts';
import { RunStatus } from '../runs/vocabulary.ts';
import { lastSeq } from '../tasks/conversation.ts';
import { topics } from '../tasks/live.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
import { sendToTask, startConversation } from '../tasks/service.ts';
import { MessageRole, TaskStatus } from '../tasks/vocabulary.ts';
import { isUuid } from '../workers/uuid.ts';
import { type McpTaskView, readMcpTask, type TaskAnchor } from './mcp-task.ts';
import { McpTaskStatus } from './vocabulary.ts';

// What `run_agent` does to ai-router's tasks: make or continue one, and wait for its answer.

/** A message for an agent, as `run_agent` takes it. */
export interface AgentMessage {
  /** What to do, or the next thing to say. */
  message: string;
  /** The caller's prompt, for a new task. A continued task keeps its own. */
  system?: string | undefined;
  /** The ai-router task to continue. Left out, a new task is made. */
  task?: string | undefined;
}

/** How a wait for an answer ended: the MCP task as last read, still working when the wait ran out. */
export interface Waited {
  anchor: TaskAnchor;
  /** Undefined when its ai-router task is gone. */
  view: McpTaskView | undefined;
}

/**
 * Continues a task of the agent's workspace with a message. A running task is steered, and its running run answers;
 * any other task is queued, and the run that is handed the message answers.
 *
 * @param runtime - The runtime.
 * @param target - The agent.
 * @param taskId - The task.
 * @param message - The message.
 * @returns Where its MCP task starts.
 * @throws NOT_FOUND for a task that isn't the workspace's; what `sendToTask` throws.
 */
async function continueTask(runtime: TaskRuntime, target: Agent, taskId: string, message: string): Promise<TaskAnchor> {
  const [task] = isUuid(taskId)
    ? await runtime.db
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, target.workspaceId)))
    : [];
  if (task === undefined) {
    throw notFound(`The workspace "${target.workspaceSlug}" has no task ${taskId}.`);
  }
  const before = await lastSeq(runtime.db, taskId);
  const sent = await sendToTask(runtime, taskId, message);
  if (sent.status !== TaskStatus.Running) {
    return { taskId, handedFrom: before + 1 };
  }
  const [steered] = await runtime.db
    .select({ handedSeq: runs.handedSeq })
    .from(runs)
    .where(and(eq(runs.taskId, taskId), eq(runs.status, RunStatus.Running), isNull(runs.endedAt)))
    .orderBy(desc(runs.startedAt))
    .limit(1);
  return { taskId, handedFrom: steered?.handedSeq ?? before + 1 };
}

/**
 * Gives an agent a message: a new task in its workspace on its runner, with `system` as the caller's prompt and the
 * message as its conversation, or, with `task`, the next message of that task.
 *
 * @param runtime - The runtime.
 * @param target - The agent.
 * @param input - The message, the prompt and the task.
 * @returns Where the MCP task that follows it starts.
 * @throws BAD_USER_INPUT for an empty message; NOT_FOUND for a task of another workspace; CONFLICT when a running
 * task's worker is offline.
 */
export async function giveMessage(runtime: TaskRuntime, target: Agent, input: AgentMessage): Promise<TaskAnchor> {
  if (input.message.trim() === '') {
    throw badInput('The message is empty: say what to do.');
  }
  if (input.task !== undefined) {
    return continueTask(runtime, target, input.task, input.message);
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
 * Whether an MCP task is still working.
 *
 * @param view - The task as read.
 * @returns True while it works.
 */
function isWorking(view: McpTaskView | undefined): boolean {
  return view !== undefined && view.state.status === McpTaskStatus.Working;
}

/**
 * Acts on a task, then waits until its MCP task stops working: it asks something, ends, or the wait runs out. The
 * wait hears the workspace's task changes from before it acts, so none is missed.
 *
 * @param runtime - The runtime.
 * @param workspaceId - The task's workspace.
 * @param act - Makes or continues the task.
 * @param signal - The client leaving: the wait ends, the task goes on.
 * @param timeoutMs - How long to wait.
 * @returns The anchor, and the MCP task as last read.
 */
export async function actAndWait(
  runtime: TaskRuntime,
  workspaceId: string,
  act: () => Promise<TaskAnchor>,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<Waited> {
  let anchor: TaskAnchor | undefined;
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
  const stopHearing = runtime.live.listen(topics.tasksOf(workspaceId), (task) => {
    if (task.id === anchor?.taskId) {
      wake();
    }
  });
  const timer = setTimeout(end, timeoutMs);
  signal.addEventListener('abort', end, { once: true });
  try {
    anchor = await act();
    let changed = nextChange();
    let view = await readMcpTask(runtime.db, anchor);
    while (isWorking(view) && !isOver) {
      await changed;
      changed = nextChange();
      view = await readMcpTask(runtime.db, anchor);
    }
    return { anchor, view };
  } finally {
    stopHearing();
    clearTimeout(timer);
    signal.removeEventListener('abort', end);
  }
}
