import { RunEventKind } from '@cubicecho/agent-core';
import type { CallToolResult } from '@cubicecho/mcp-host';
import { and, asc, desc, eq, gte, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client.ts';
import { runEvents } from '../db/tables/run-events.ts';
import { type Run, runs } from '../db/tables/runs.ts';
import { taskMessages } from '../db/tables/task-messages.ts';
import { type Task, tasks } from '../db/tables/tasks.ts';
import { workspaces } from '../db/tables/workspaces.ts';
import { RunStatus } from '../runs/vocabulary.ts';
import { textOf, toChatMessage } from '../tasks/conversation.ts';
import { MessageRole, TaskStatus } from '../tasks/vocabulary.ts';
import { isUuid } from '../workers/uuid.ts';
import { McpTaskStatus } from './vocabulary.ts';

// An MCP task, read from the stored task, its runs and their events, so it holds across a restart. It follows its
// ai-router task from the message `run_agent` gave it until a run ends it.

/**
 * Where an MCP task starts in its ai-router task: the runs handed at least `handedFrom` messages are the ones that
 * answer it.
 */
export interface TaskAnchor {
  taskId: string;
  handedFrom: number;
}

/** A tool call a run made, as `structuredContent.toolCalls` lists it. */
export interface ToolCallSummary {
  name: string;
  /** The arguments the model chose, as it sent them. */
  arguments: string;
  /** What the tool said. Absent while the call has no result. */
  result?: string;
}

/** What an MCP task is now. */
export type McpTaskState =
  | { status: typeof McpTaskStatus.Working; statusMessage: string }
  | { status: typeof McpTaskStatus.InputRequired; question: string; key: string }
  | { status: typeof McpTaskStatus.Completed; result: CallToolResult }
  | { status: typeof McpTaskStatus.Cancelled; statusMessage: string };

/** An MCP task as `tasks/get` and `run_agent` read it. */
export interface McpTaskView {
  /** The MCP task's id. */
  taskId: string;
  anchor: TaskAnchor;
  /** The ai-router task. */
  task: Task;
  state: McpTaskState;
  createdAt: Date;
  lastUpdatedAt: Date;
}

/** What joins an ai-router task's id and the anchor's message count in an MCP task's id. */
const ID_SEPARATOR = '.';
/** What a working task with no run yet says. */
const QUEUED_MESSAGE = 'Queued: waiting for a worker to take it.';
/** What a stopped or closed task says. */
const CANCELLED_MESSAGE = 'The task was stopped before it answered.';
/** The tool kinds a run's events carry. */
const TOOL_KINDS: readonly string[] = [RunEventKind.ToolCall, RunEventKind.ToolResult];
/** How `statusMessage` names an event's kind. Any other kind is named as it is. */
const EVENT_LABELS: Readonly<Record<string, string>> = {
  [RunEventKind.ToolCall]: 'tool call',
  [RunEventKind.ToolResult]: 'tool result',
  [RunEventKind.Thinking]: 'thinking',
  [RunEventKind.Output]: 'writing',
  [RunEventKind.Turn]: 'new turn',
  [RunEventKind.Usage]: 'turn done',
};
/** The task statuses that end an MCP task without an answer. */
const CANCELLED_TASK: ReadonlySet<TaskStatus> = new Set([TaskStatus.Cancelled, TaskStatus.Done]);
/** The task statuses whose MCP task is still working. */
const WORKING_TASK: ReadonlySet<TaskStatus> = new Set([TaskStatus.Queued, TaskStatus.Running]);

/** The fields of a stored run event this module reads. */
const storedEventSchema = z.looseObject({
  id: z.string().optional(),
  name: z.string().optional(),
  text: z.string().optional(),
});

/**
 * The MCP task id of an anchor.
 *
 * @param anchor - The anchor.
 * @returns `<task id>.<handedFrom>`.
 */
export function mcpTaskIdOf(anchor: TaskAnchor): string {
  return `${anchor.taskId}${ID_SEPARATOR}${anchor.handedFrom}`;
}

/**
 * Reads an MCP task id back.
 *
 * @param mcpTaskId - The id, as `run_agent` gave it.
 * @returns The anchor, or undefined for an id `run_agent` never makes.
 */
export function anchorOf(mcpTaskId: string): TaskAnchor | undefined {
  const cut = mcpTaskId.lastIndexOf(ID_SEPARATOR);
  const taskId = mcpTaskId.slice(0, cut);
  const handedFrom = Number(mcpTaskId.slice(cut + 1));
  const isAnchor = cut !== -1 && isUuid(taskId) && Number.isSafeInteger(handedFrom) && handedFrom > 0;
  return isAnchor ? { taskId, handedFrom } : undefined;
}

/**
 * A run event's fields, as far as they are there.
 *
 * @param data - The stored event.
 * @returns Its id, name and text.
 */
function eventFields(data: unknown): z.infer<typeof storedEventSchema> {
  const parsed = storedEventSchema.safeParse(data);
  return parsed.success ? parsed.data : {};
}

/**
 * The tool calls a run made, each with its result, in the order it made them.
 *
 * @param db - The database.
 * @param runId - The run.
 * @returns The calls.
 */
async function toolCallsOf(db: DB, runId: string): Promise<ToolCallSummary[]> {
  const rows = await db
    .select({ kind: runEvents.kind, data: runEvents.data })
    .from(runEvents)
    .where(and(eq(runEvents.runId, runId), inArray(runEvents.kind, [...TOOL_KINDS])))
    .orderBy(asc(runEvents.seq));
  const calls: Array<ToolCallSummary & { id?: string }> = [];
  for (const row of rows) {
    const { id, name = '', text = '' } = eventFields(row.data);
    if (row.kind === RunEventKind.ToolCall) {
      calls.push({ name, arguments: text, ...(id === undefined ? {} : { id }) });
      continue;
    }
    const call = calls.find((made) => made.result === undefined && (id === undefined || made.id === id));
    if (call !== undefined) {
      call.result = text;
    }
  }
  return calls.map(({ id: _id, ...call }) => call);
}

/**
 * The text of the last assistant message a run's finish stored: its answer, or the question it asked.
 *
 * @param db - The database.
 * @param runId - The run.
 * @returns The text, empty when it said nothing.
 */
async function lastAnswerOf(db: DB, runId: string): Promise<string> {
  const [row] = await db
    .select({ role: taskMessages.role, content: taskMessages.content })
    .from(taskMessages)
    .where(and(eq(taskMessages.runId, runId), eq(taskMessages.role, MessageRole.Assistant)))
    .orderBy(desc(taskMessages.seq))
    .limit(1);
  return row === undefined ? '' : textOf(toChatMessage(row).content);
}

/**
 * The tool result of an ended MCP task: the answer as text, and the task, run, tool calls and usage as structured
 * content. A failed run is an error result.
 *
 * @param db - The database.
 * @param task - The ai-router task, with its workspace's slug.
 * @param run - The run that ended it, or undefined when none did (a task that failed before any run of it).
 * @returns The result.
 */
async function resultOf(db: DB, task: Task & { workspace: string }, run: Run | undefined): Promise<CallToolResult> {
  const isError = task.status === TaskStatus.Failed || run?.status === RunStatus.Failed;
  const answer = run === undefined ? '' : await lastAnswerOf(db, run.id);
  const failure = `The run failed: ${run?.error ?? 'no reason was given'}.`;
  const structured = {
    task: { id: task.id, title: task.title, status: task.status, workspace: task.workspace },
    run:
      run === undefined
        ? null
        : {
            id: run.id,
            status: run.status,
            harness: run.harness,
            model: run.model,
            worker: run.workerName,
            error: run.error,
          },
    toolCalls: run === undefined ? [] : await toolCallsOf(db, run.id),
    usage: run?.usage ?? null,
  };
  return { content: [{ type: 'text', text: isError ? failure : answer }], structuredContent: structured, isError };
}

/**
 * What a working task says: the latest event of its latest run, or that it waits for a worker.
 *
 * @param db - The database.
 * @param run - Its latest run, if one has started.
 * @returns The message, and when that event was stored.
 */
async function workingMessage(db: DB, run: Run | undefined): Promise<{ text: string; at?: Date }> {
  if (run === undefined) {
    return { text: QUEUED_MESSAGE };
  }
  const [event] = await db
    .select({ kind: runEvents.kind, data: runEvents.data, createdAt: runEvents.createdAt })
    .from(runEvents)
    .where(eq(runEvents.runId, run.id))
    .orderBy(desc(runEvents.seq))
    .limit(1);
  if (event === undefined) {
    return { text: `Running on ${run.workerName}.` };
  }
  const { name = '' } = eventFields(event.data);
  const label = EVENT_LABELS[event.kind] ?? event.kind;
  return { text: name === '' ? label : `${label}: ${name}`, at: event.createdAt };
}

/**
 * Reads an MCP task.
 *
 * @param db - The database.
 * @param anchor - Where it starts in its ai-router task.
 * @returns It, or undefined when its ai-router task is gone.
 *
 * @remarks
 * The first run that answered it (`completed`) ends it for good, so a later message to the same ai-router task
 * doesn't change its result. Until then its ai-router task's status says where it is.
 */
export async function readMcpTask(db: DB, anchor: TaskAnchor): Promise<McpTaskView | undefined> {
  const [task] = await db
    .select({ task: tasks, workspace: workspaces.slug })
    .from(tasks)
    .innerJoin(workspaces, eq(workspaces.id, tasks.workspaceId))
    .where(eq(tasks.id, anchor.taskId));
  if (task === undefined) {
    return undefined;
  }
  const scope = await db
    .select()
    .from(runs)
    .where(and(eq(runs.taskId, anchor.taskId), gte(runs.handedSeq, anchor.handedFrom)))
    .orderBy(asc(runs.startedAt), asc(runs.id));
  const [opening] = await db
    .select({ createdAt: taskMessages.createdAt })
    .from(taskMessages)
    .where(and(eq(taskMessages.taskId, anchor.taskId), eq(taskMessages.seq, anchor.handedFrom)));
  const withSlug = { ...task.task, workspace: task.workspace };
  const answered = scope.find((run) => run.status === RunStatus.Completed);
  const latest = scope.at(-1);
  let state: McpTaskState;
  let lastEventAt: Date | undefined;
  if (answered !== undefined) {
    state = { status: McpTaskStatus.Completed, result: await resultOf(db, withSlug, answered) };
  } else if (WORKING_TASK.has(task.task.status)) {
    const message = await workingMessage(db, latest);
    lastEventAt = message.at;
    state = { status: McpTaskStatus.Working, statusMessage: message.text };
  } else if (task.task.status === TaskStatus.NeedsYou && latest !== undefined) {
    state = { status: McpTaskStatus.InputRequired, question: await lastAnswerOf(db, latest.id), key: latest.id };
  } else if (CANCELLED_TASK.has(task.task.status)) {
    state = { status: McpTaskStatus.Cancelled, statusMessage: CANCELLED_MESSAGE };
  } else {
    state = { status: McpTaskStatus.Completed, result: await resultOf(db, withSlug, latest) };
  }
  const updates = [task.task.updatedAt, lastEventAt, latest?.endedAt ?? undefined].flatMap((at) =>
    at === undefined ? [] : [at.getTime()],
  );
  return {
    taskId: mcpTaskIdOf(anchor),
    anchor,
    task: task.task,
    state,
    createdAt: opening?.createdAt ?? task.task.createdAt,
    lastUpdatedAt: new Date(Math.max(...updates)),
  };
}
