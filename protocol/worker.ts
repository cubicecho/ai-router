/**
 * The worker protocol: what a worker and the app say to each other, shared by both ends.
 *
 * @remarks
 * A worker says hello, then holds one server-sent event stream open, the channel, which carries what the app asks of
 * it. Each SSE event's `data` is one {@link ChannelMessage} as JSON; a heartbeat is an SSE comment line. Everything
 * the worker says goes up as an ordinary JSON request. This file imports nothing but zod and agent-core's types.
 */
import type { AgentLoopOptions, LoopUsage, RunEventInput } from '@cubicecho/agent-core';
import { z } from 'zod';

/** Where the worker doors are mounted on the app. */
export const WORKERS_PATH = '/workers';

/** How often the app writes a heartbeat on an open channel. */
export const WORKER_HEARTBEAT_MS = 15_000;

/** The doors, as Express route patterns. */
export const WORKER_ROUTES = {
  hello: `${WORKERS_PATH}/hello`,
  channel: `${WORKERS_PATH}/:workerId/channel`,
  claim: `${WORKERS_PATH}/:workerId/claim`,
  events: `${WORKERS_PATH}/runs/:runId/events`,
  finish: `${WORKERS_PATH}/runs/:runId/finish`,
  terminal: `${WORKERS_PATH}/runs/:runId/terminal`,
  terminalClosed: `${WORKERS_PATH}/runs/:runId/terminal/closed`,
} as const;

/** The doors' paths, filled in, for the worker to call. */
export const WORKER_DOORS = {
  hello: (): string => WORKER_ROUTES.hello,
  channel: (workerId: string): string => `${WORKERS_PATH}/${encodeURIComponent(workerId)}/channel`,
  claim: (workerId: string): string => `${WORKERS_PATH}/${encodeURIComponent(workerId)}/claim`,
  events: (runId: string): string => `${WORKERS_PATH}/runs/${encodeURIComponent(runId)}/events`,
  finish: (runId: string): string => `${WORKERS_PATH}/runs/${encodeURIComponent(runId)}/finish`,
  terminal: (runId: string): string => `${WORKERS_PATH}/runs/${encodeURIComponent(runId)}/terminal`,
  terminalClosed: (runId: string): string => `${WORKERS_PATH}/runs/${encodeURIComponent(runId)}/terminal/closed`,
} as const;

/** What a run runs on. */
export const Harness = {
  /** agent-core's loop, calling models at the assignment's `modelsUrl`. */
  AgentCore: 'agent-core',
  /** Claude Code in its terminal. */
  Claude: 'claude',
  /** opencode, driven over the HTTP API of an `opencode serve` the worker runs, calling models at `modelsUrl`. */
  OpenCode: 'opencode',
} as const;
export type Harness = (typeof Harness)[keyof typeof Harness];

/** The harnesses that call models at the assignment's `modelsUrl`, each as `<provider>/<model>`. */
export const ROUTER_MODEL_HARNESSES: readonly Harness[] = Object.freeze([Harness.AgentCore, Harness.OpenCode]);

/** The harnesses whose session lives on the worker that ran it, so a task's next run goes back there. */
export const SESSION_HARNESSES: readonly Harness[] = Object.freeze([Harness.Claude, Harness.OpenCode]);

/** How a run ended, which sets its task's status. */
export const RunOutcome = {
  /** The turn ended normally: the task waits for a reply. */
  Idle: 'idle',
  /** The agent asked a person something; the question is the last assistant message. */
  NeedsYou: 'needs_you',
  /** The run failed; `error` says why. */
  Failed: 'failed',
} as const;
export type RunOutcome = (typeof RunOutcome)[keyof typeof RunOutcome];

/** The errors a worker finishes a run with when the run did not fail by itself. */
export const RunError = {
  /** The app cancelled the run. */
  Cancelled: 'cancelled',
  /** The worker was stopped while it held the run. */
  WorkerStopped: 'worker stopped',
} as const;
export type RunError = (typeof RunError)[keyof typeof RunError];

/** What the channel carries. */
export const ChannelMessageType = {
  /** A task is queued that this worker may be able to take: try `claim`. */
  Wake: 'wake',
  /** Steering text for a run; it joins the conversation at the next turn. */
  Input: 'input',
  /** Raw keystrokes (base64) from an attached person. */
  Keys: 'keys',
  /** The attached terminal's size. */
  Resize: 'resize',
  /** Stop the run and finish it `failed`, with the error `cancelled`. */
  Cancel: 'cancel',
  /** The run's task is closed: stop the Claude Code kept open after the run, if it is still waiting for the task. */
  Release: 'release',
} as const;
export type ChannelMessageType = (typeof ChannelMessageType)[keyof typeof ChannelMessageType];

/** One message of a conversation, in OpenAI chat format, as agent-core reads it. */
export type ChatMessage = AgentLoopOptions['messages'][number];

const chatMessageShape = z.looseObject({ role: z.enum(['system', 'developer', 'user', 'assistant', 'tool']) });
const runEventShape = z.looseObject({ kind: z.string().min(1) });

/** A chat message: checked for its role, the rest kept as sent. */
export const chatMessageSchema = z.custom<ChatMessage>((value) => chatMessageShape.safeParse(value).success, {
  message: 'Expected an OpenAI chat message with a role.',
});

/** One of agent-core's run events, as the worker reports it. The app numbers it (`seq`). */
export const runEventInputSchema = z.custom<RunEventInput>((value) => runEventShape.safeParse(value).success, {
  message: "Expected an agent-core run event with a 'kind'.",
});

/** A harness a worker offers, with the models it can run on it. */
export const offeredHarnessSchema = z.object({
  name: z.enum(Harness),
  /** Empty means any model the workspace offers: `agent-core` calls the workspace's own `/v1`. */
  models: z.array(z.string().min(1)),
});
export type OfferedHarness = z.infer<typeof offeredHarnessSchema>;

/** `POST /workers/hello`: who the worker is and what it can run. */
export const helloSchema = z.object({
  name: z.string().min(1),
  /** The machine it runs on: its machine id, or its hostname. */
  machine: z.string().min(1),
  version: z.string().min(1),
  harnesses: z.array(offeredHarnessSchema),
  /** The workspaces it serves; `null` means any. */
  workspaces: z.array(z.string().min(1)).nullable(),
  maxConcurrentRuns: z.int().positive(),
  /** The runs it still holds. The app ends any run it gave this worker that isn't here. */
  runs: z.array(z.string().min(1)),
  /**
   * The names of its own MCP servers (`WORKER_SERVERS`), offered to its runs beside the workspace's. Only the names:
   * a local server's config never leaves its worker. A worker from before them says nothing, which is none.
   */
  localServers: z.array(z.string().min(1)).default([]),
});
export type Hello = z.infer<typeof helloSchema>;

/** The answer to a hello. */
export const helloAnswerSchema = z.object({ workerId: z.string().min(1) });
export type HelloAnswer = z.infer<typeof helloAnswerSchema>;

/** `GET /workers/:workerId/channel`: one SSE event's data. */
export const channelMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal(ChannelMessageType.Wake) }),
  z.object({ type: z.literal(ChannelMessageType.Input), runId: z.string().min(1), text: z.string() }),
  z.object({ type: z.literal(ChannelMessageType.Keys), runId: z.string().min(1), data: z.string() }),
  z.object({
    type: z.literal(ChannelMessageType.Resize),
    runId: z.string().min(1),
    cols: z.int().positive(),
    rows: z.int().positive(),
  }),
  z.object({ type: z.literal(ChannelMessageType.Cancel), runId: z.string().min(1) }),
  z.object({ type: z.literal(ChannelMessageType.Release), runId: z.string().min(1) }),
]);
export type ChannelMessage = z.infer<typeof channelMessageSchema>;

/** A path on the app, such as `/v1/w/work`. The worker puts it under the address it reaches the app at. */
const appPathSchema = z.string().startsWith('/');

/** `POST /workers/:workerId/claim`'s answer: one task to run. 204 means there is none. */
export const claimAnswerSchema = z.object({
  runId: z.string().min(1),
  taskId: z.string().min(1),
  workspace: z.string().min(1),
  harness: z.enum(Harness),
  model: z.string().min(1),
  /** The task's system prompt, the caller's: put before the conversation. Null for none. */
  systemPrompt: z.string().nullable(),
  /** The task's conversation so far, ending with the newest user message. */
  messages: z.array(chatMessageSchema),
  /** `/v1/w/<workspace>`: where `agent-core` and opencode call models, each as `<provider>/<model>`, counted to the workspace. */
  modelsPath: appPathSchema,
  /** `/mcp/w/<workspace>`: the workspace's tools. */
  mcpPath: appPathSchema,
  /**
   * What the last run's `finish` returned; for `claude` and `opencode`, the session to resume. Null for such a run on
   * another worker than the task's last one of that harness, since the session lives on that worker.
   */
  harnessSession: z.string().nullable(),
});
export type ClaimAnswer = z.infer<typeof claimAnswerSchema>;

/**
 * A claimed task as the worker runs it, and hands to a harness's child: the claim's answer, its paths put under the
 * address the worker reaches the app at (`AI_ROUTER_URL`), so a run calls the app the same way its worker does.
 */
export const assignmentSchema = claimAnswerSchema.omit({ modelsPath: true, mcpPath: true }).extend({
  /** `<app>/v1/w/<workspace>`. */
  modelsUrl: z.url(),
  /** `<app>/mcp/w/<workspace>`. */
  mcpUrl: z.url(),
});
export type Assignment = z.infer<typeof assignmentSchema>;

/** `POST /workers/runs/:runId/events`. */
export const runEventsBatchSchema = z.object({ events: z.array(runEventInputSchema) });
export type RunEventsBatch = z.infer<typeof runEventsBatchSchema>;

/** What a run spent, as agent-core counts it. */
export const runUsageSchema = z.object({
  promptTokens: z.number().nonnegative(),
  completionTokens: z.number().nonnegative(),
  totalTokens: z.number().nonnegative(),
  cachedTokens: z.number().nonnegative().optional(),
  cacheReported: z.boolean().optional(),
}) satisfies z.ZodType<Partial<LoopUsage>>;
export type RunUsage = z.infer<typeof runUsageSchema>;

/** `POST /workers/runs/:runId/finish`: how the run ended. */
export const runFinishSchema = z.object({
  outcome: z.enum(RunOutcome),
  /** Why it failed, on `failed` only. */
  error: z.string().optional(),
  /** The messages this run added to the conversation, in order: steering input, answers, tool calls and results. */
  messages: z.array(chatMessageSchema),
  usage: runUsageSchema.optional(),
  /** What the next run of the task gets back as `harnessSession`. */
  harnessSession: z.string().optional(),
});
export type RunFinish = z.infer<typeof runFinishSchema>;
