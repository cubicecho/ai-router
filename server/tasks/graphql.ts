import { badInput, notFound } from '@cubicecho/server-kit/graphql';
import { eq } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import type { Task } from '../db/tables/tasks.ts';
import { workspaces } from '../db/tables/workspaces.ts';
import { TASK_HISTORY_DEFAULTS } from '../defaults.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import type { SchemaExtension } from '../graphql/schema-extension.ts';
import { selectedId } from '../graphql/selected-id.ts';
import { isUuid } from '../workers/uuid.ts';
import { readHistory, type TaskHistory } from './history.ts';
import { type RunEventRow, topics } from './live.ts';
import { closeTask, retryTask, sendToTask, startTask, stopTask } from './service.ts';

const TASKS_SDL = parse(`
  extend type Mutation {
    "Starts a task in a workspace: queued, with its first message. Left out, the title is made from the message and the workspace's default runner runs it."
    startTask(workspace: String!, message: String!, title: String, runnerId: ID): Task!
    "Sends a message to a task. A running task is steered; an idle, waiting or ended one keeps it and is queued for its next run."
    sendToTask(taskId: ID!, text: String!): Task!
    "Stops a queued or running task: it is cancelled, its worker stops the run, and a Claude Code kept open after its last run is stopped."
    stopTask(taskId: ID!): Task!
    "Closes a task: it is done. A running run is stopped first, and a Claude Code kept open after its last run is stopped. A new message reopens it."
    closeTask(taskId: ID!): Task!
    "Queues a failed or cancelled task again."
    retryTask(taskId: ID!): Task!
  }

  "One page of a task's history: some of its runs and the messages that go with them."
  type TaskHistory {
    "The page's runs, oldest first."
    runs: [Run!]!
    "The messages the page's runs stored, and the prompts that came before them, by seq."
    messages: [TaskMessage!]!
    "Pass it as \`before\` for the next, older page. Null when there is none."
    before: String
    "Whether there are older runs."
    hasMore: Boolean!
  }

  extend type Task {
    "The task's runs a page at a time, newest page first, with their messages. Each run brings its whole timeline, so a page is \`limit\` runs (10 unless asked, at most 50). The first page also has the prompts no run has taken yet."
    history(before: String, limit: Int): TaskHistory!
  }

  extend type Subscription {
    "Fires when any task in the workspace changes, with the task as it is now."
    taskChanged(workspace: String!): Task!
    "Each event of the task's runs once it is stored, in order. It follows from the moment it starts: read the stored ones first."
    runEventAdded(taskId: ID!): RunEvent!
  }
`);

/** The arguments that name a task. */
interface TaskArgs {
  taskId: string;
}

/** `startTask`'s arguments. */
interface StartTaskArgs {
  workspace: string;
  message: string;
  title?: string | null;
  runnerId?: string | null;
}

/** `Task.history`'s arguments. */
interface HistoryArgs {
  before?: string | null;
  limit?: number | null;
}

/**
 * Prices a page of history as the generated lists are priced: what one run costs, times the runs it may hold.
 *
 * @param options - The field's arguments and what its selection costs.
 * @param options.args - Its arguments.
 * @param options.childComplexity - What its selection costs.
 * @returns The price.
 */
function historyCost({ args, childComplexity }: { args: HistoryArgs; childComplexity: number }): number {
  const runs = Math.min(args.limit ?? TASK_HISTORY_DEFAULTS.runsPerPage, TASK_HISTORY_DEFAULTS.maxRunsPerPage);
  return Math.max(runs, 1) * Math.max(childComplexity, 1);
}

/**
 * Reads a task id argument.
 *
 * @param taskId - The argument.
 * @returns It.
 * @throws NOT_FOUND when it can't be a task's id.
 */
function taskIdOf(taskId: string): string {
  if (!isUuid(taskId)) {
    throw notFound('Task not found.');
  }
  return taskId;
}

/**
 * Adds the task mutations and subscriptions.
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
function extendTasks(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, TASKS_SDL);
  const mutations = objectType(extended, 'Mutation').getFields();
  mutations.startTask.resolve = (_parent: unknown, args: StartTaskArgs, { tasks }: GraphQLContext): Promise<Task> => {
    if (args.runnerId != null && !isUuid(args.runnerId)) {
      throw badInput("That runner is not one of the workspace's.");
    }
    return startTask(tasks, args);
  };
  mutations.sendToTask.resolve = (
    _parent: unknown,
    { taskId, text }: TaskArgs & { text: string },
    { tasks }: GraphQLContext,
  ): Promise<Task> => sendToTask(tasks, taskIdOf(taskId), text);
  mutations.stopTask.resolve = (_parent: unknown, { taskId }: TaskArgs, { tasks }: GraphQLContext): Promise<Task> =>
    stopTask(tasks, taskIdOf(taskId));
  mutations.closeTask.resolve = (_parent: unknown, { taskId }: TaskArgs, { tasks }: GraphQLContext): Promise<Task> =>
    closeTask(tasks, taskIdOf(taskId));
  mutations.retryTask.resolve = (_parent: unknown, { taskId }: TaskArgs, { tasks }: GraphQLContext): Promise<Task> =>
    retryTask(tasks, taskIdOf(taskId));

  const history = objectType(extended, 'Task').getFields().history;
  history.resolve = (parent: Partial<Task>, args: HistoryArgs, { db }: GraphQLContext): Promise<TaskHistory> =>
    readHistory(db, selectedId(parent, 'task', 'history'), args);
  history.extensions = { ...history.extensions, complexity: historyCost };

  const subscriptions = objectType(extended, 'Subscription').getFields();
  subscriptions.taskChanged.subscribe = async (
    _parent: unknown,
    { workspace }: { workspace: string },
    { db, tasks, request }: GraphQLContext,
  ): Promise<AsyncIterableIterator<Task>> => {
    const [row] = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.slug, workspace));
    if (row === undefined) {
      throw notFound(`There is no workspace "${workspace}".`);
    }
    return tasks.live.follow(topics.tasksOf(row.id), request?.signal);
  };
  subscriptions.taskChanged.resolve = (task: Task): Task => task;
  subscriptions.runEventAdded.subscribe = (
    _parent: unknown,
    { taskId }: TaskArgs,
    { tasks, request }: GraphQLContext,
  ): AsyncIterableIterator<RunEventRow> => tasks.live.follow(topics.runEventsOf(taskIdOf(taskId)), request?.signal);
  subscriptions.runEventAdded.resolve = (event: RunEventRow): RunEventRow => event;
  return extended;
}

/**
 * Tasks and their conversations in the schema: generated reads and deletes, the hand-written task mutations, and the
 * live subscriptions. Tasks are made and moved only through those mutations, which keep the conversation, the runs
 * and the workers in step; a conversation is appended to by the app alone, which numbers it.
 */
export const tasksGraphQL: SchemaExtension = {
  concept: 'tasks',
  hiddenColumns: {},
  handWrittenTables: ['tasks', 'taskMessages'],
  writeHooks: {},
  constraintMessages: {},
  extend: extendTasks,
};
