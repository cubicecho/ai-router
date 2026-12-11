// The server's tunable values, one group per concept they tune. Imports nothing.

/** How the server listens. */
export interface ListenSettings {
  /** The port it listens on when `PORT` is unset. */
  port: number;
  /** The interface it binds: every one, so the container's port mapping decides who can reach it. */
  host: string;
}

/** The server's listen defaults. */
export const LISTEN_DEFAULTS: Readonly<ListenSettings> = Object.freeze({
  port: 3000,
  host: '0.0.0.0',
});

/** The Postgres pool. */
export interface PoolSettings {
  /** How long shutdown waits for running queries before it cancels them. */
  closeTimeoutSeconds: number;
}

/** The pool's defaults. */
export const POOL_DEFAULTS: Readonly<PoolSettings> = Object.freeze({
  closeTimeoutSeconds: 5,
});

/** Sealing the secrets the app keeps: providers' keys, servers' env and headers. */
export interface SealingSettings {
  /** The shortest `AI_ROUTER_SECRET_KEY` accepted. */
  minSecretLength: number;
  /** How many random bytes a sealing key made at first start has. */
  generatedKeyBytes: number;
}

/** The sealing defaults. */
export const SEALING_DEFAULTS: Readonly<SealingSettings> = Object.freeze({
  minSecretLength: 16,
  generatedKeyBytes: 32,
});

/** What the first start creates. */
export interface FirstStartSettings {
  /** The slug of the workspace made when there is none. */
  defaultWorkspaceSlug: string;
  /** Its name. */
  defaultWorkspaceName: string;
}

/** The first start's defaults. */
export const FIRST_START_DEFAULTS: Readonly<FirstStartSettings> = Object.freeze({
  defaultWorkspaceSlug: 'default',
  defaultWorkspaceName: 'Default',
});

/** Calls to a provider: the models door's forwarding, and `testProvider`. */
export interface ProviderCallSettings {
  /** How long a provider may take to start answering a chat call (its headers), in seconds. A stream then runs on. */
  responseTimeoutSeconds: number;
  /** How long `testProvider` waits for a provider's model list, in seconds. */
  testTimeoutSeconds: number;
}

/** The provider call defaults. */
export const PROVIDER_CALL_DEFAULTS: Readonly<ProviderCallSettings> = Object.freeze({
  responseTimeoutSeconds: 600,
  testTimeoutSeconds: 10,
});

/** The models door, `/v1`. */
export interface ModelsDoorSettings {
  /** The largest chat body it takes, as `express.json` reads it. A call carries the whole conversation. */
  bodyLimit: string;
  /** How long a provider may take to answer `/v1/props`, in seconds. */
  propsTimeoutSeconds: number;
}

/** The models door's defaults. */
export const MODELS_DOOR_DEFAULTS: Readonly<ModelsDoorSettings> = Object.freeze({
  bodyLimit: '32mb',
  propsTimeoutSeconds: 10,
});

/** Pools on `/v1`. */
export interface PoolsSettings {
  /** The most targets one pool may have. The web app reads a pool's targets up to this many. */
  maxTargets: number;
}

/** The pools' defaults. */
export const POOLS_DEFAULTS: Readonly<PoolsSettings> = Object.freeze({
  maxTargets: 32,
});

/** Counting what `/v1` answers. */
export interface UsageSettings {
  /** The largest JSON answer read for its token counts, in bytes. A larger one is relayed and counted as a call only. */
  maxReadBodyBytes: number;
  /** How many days `usageReport` covers when it is not told, today included. */
  reportDays: number;
  /** The most days `usageReport` covers. */
  maxReportDays: number;
}

/** The usage counts' defaults. */
export const USAGE_DEFAULTS: Readonly<UsageSettings> = Object.freeze({
  maxReadBodyBytes: 8_388_608,
  reportDays: 30,
  maxReportDays: 366,
});

/** Each provider's model list, as `/v1/models` and `providerModels` read it. */
export interface ModelListSettings {
  /**
   * How long a provider may take to list its models, in seconds, and then each llama.cpp model's `/props`. One that
   * takes longer is left out of `/v1/models`.
   */
  timeoutSeconds: number;
  /** How long a provider's answer is kept in memory, a failure included, in seconds. */
  cacheSeconds: number;
}

/** The model list defaults. */
export const MODEL_LIST_DEFAULTS: Readonly<ModelListSettings> = Object.freeze({
  timeoutSeconds: 5,
  cacheSeconds: 60,
});

/** Reaching the MCP servers a workspace's `/mcp/w/<workspace>` offers tools from. */
export interface ToolsSettings {
  /** How long connecting to a server may take: the handshake and its tool list together. */
  connectTimeoutMs: number;
  /** How long one tool call may take on a server. */
  callTimeoutMs: number;
  /**
   * How long a command server's child may go without a call before it is stopped; the next call starts it again. A
   * url server is never stopped.
   */
  commandIdleMs: number;
  /** How long `testServer` waits for a server to connect and list its tools. */
  testTimeoutMs: number;
  /** The largest JSON-RPC body `/mcp/w/<workspace>` reads. */
  maxRequestBodyBytes: number;
  /** How many distinct merged instructions `/mcp/w/<workspace>` keeps a server built for; the oldest goes first. */
  maxInstructionVariants: number;
  /** How long a session handle may go without a call before it is closed, with the instance it holds. */
  handleIdleMs: number;
  /** How many session handles may be open on one server at once, across every workspace. */
  maxHandlesPerServer: number;
  /** How much of a server's last error `Server.runtime` keeps, from its end, in characters. */
  runtimeErrorChars: number;
  /**
   * How long a server's question waits for the client of the call that caused it to answer. Past it the server is
   * answered `cancel`, and a call waiting on a 2026-07-28 client's retry is stopped.
   */
  questionWaitMs: number;
  /** How many of a server's newest calls its activity log keeps in memory; the oldest goes first. */
  activityEntries: number;
  /** How much of each value an activity entry keeps (params, result, error, target), in characters. */
  activityValueChars: number;
}

/** The tools' defaults. */
export const TOOLS_DEFAULTS: Readonly<ToolsSettings> = Object.freeze({
  connectTimeoutMs: 15_000,
  callTimeoutMs: 300_000,
  // 5 minutes.
  commandIdleMs: 300_000,
  testTimeoutMs: 15_000,
  maxRequestBodyBytes: 4_194_304,
  maxInstructionVariants: 64,
  // 30 minutes.
  handleIdleMs: 1_800_000,
  maxHandlesPerServer: 16,
  runtimeErrorChars: 2000,
  // 10 minutes.
  questionWaitMs: 600_000,
  activityEntries: 200,
  activityValueChars: 8000,
});

/** How the app keeps its workers. */
export interface WorkerSettings {
  /** How long a worker whose channel closed may take to dial in again before its open runs fail. */
  reconnectGraceMs: number;
  /** How often an open channel gets a heartbeat comment. */
  heartbeatMs: number;
  /** The largest body a worker door takes: a finish carries every message its run added. */
  bodyLimit: string;
}

/** The workers' defaults. `heartbeatMs` is `WORKER_HEARTBEAT_MS` in `protocol/worker.ts`, which the worker reads too. */
export const WORKER_DEFAULTS: Readonly<WorkerSettings> = Object.freeze({
  reconnectGraceMs: 30_000,
  heartbeatMs: 15_000,
  bodyLimit: '20mb',
});

/** How tasks are made and waited on. */
export interface TaskSettings {
  /** The longest title made from a task's first message, in characters. */
  titleLength: number;
  /**
   * How long a task queued again waits for the worker that ran its latest run, while that worker is online, may take
   * it and is under its limit, before any other worker may take it.
   */
  lastWorkerGraceMs: number;
}

/** The tasks' defaults. */
export const TASK_DEFAULTS: Readonly<TaskSettings> = Object.freeze({
  titleLength: 80,
  lastWorkerGraceMs: 3000,
});

/** A workspace's door in loader mode: `search_tools`, `load_tools` and `call_tool` in place of every tool. */
export interface ToolLoaderSettings {
  /** How many tools `search_tools` answers when the call names no `limit`. */
  searchLimit: number;
  /** The most `search_tools` answers, and `load_tools` loads, in one call. */
  maxPerCall: number;
  /**
   * How far the best match of a search must outrank the second, as a ratio of their scores, for `search_tools` to give
   * its schema too, saving the `load_tools` call. One match alone is always given.
   */
  autoLoadRatio: number;
  /** How many servers the overview in `search_tools`'s description names; the rest are counted. */
  overviewServers: number;
  /** How many of each server's tools the overview names. */
  overviewNamesPerServer: number;
}

/** The loader mode's defaults. */
export const TOOL_LOADER_DEFAULTS: Readonly<ToolLoaderSettings> = Object.freeze({
  searchLimit: 8,
  maxPerCall: 20,
  autoLoadRatio: 2,
  overviewServers: 40,
  overviewNamesPerServer: 4,
});

/** Root `/mcp`: the agents as tools, and MCP tasks over ai-router's tasks. */
export interface AgentToolsSettings {
  /** How long a client may poll an MCP task, as `ttlMs` advertises it. The ai-router task itself is kept for good. */
  taskTtlMs: number;
  /** How often a client is asked to poll `tasks/get`, as `pollIntervalMs`. */
  pollIntervalMs: number;
  /**
   * How long a check (`run_agent` with `task` alone) waits for a working task to stop working before it answers
   * where the task is. Under min-agent's 2-minute tool call limit.
   */
  checkWaitMs: number;
  /** The largest JSON-RPC body `/mcp` reads. */
  maxRequestBodyBytes: number;
}

/** Root `/mcp`'s defaults. */
export const AGENT_TOOLS_DEFAULTS: Readonly<AgentToolsSettings> = Object.freeze({
  // 24 hours.
  taskTtlMs: 86_400_000,
  pollIntervalMs: 2000,
  // 30 seconds.
  checkWaitMs: 30_000,
  // 1 MiB.
  maxRequestBodyBytes: 1_048_576,
});

/** Attach: a run's terminal, as the `/runs` doors serve it. */
export interface TerminalSettings {
  /** How many of a run's newest terminal bytes are kept for whoever attaches next. */
  bufferBytes: number;
  /**
   * How long a run's terminal may print nothing before it counts as closed: its buffer is dropped and its followers
   * are ended. A backstop for a worker that never said it closed, so longer than a worker keeps an idle Claude Code
   * open by default (1 hour).
   */
  dropAfterQuietMs: number;
  /** How often an attached stream gets a heartbeat comment, so a proxy doesn't close a quiet one. */
  heartbeatMs: number;
  /** The largest body `keys` and `resize` take. */
  bodyLimit: string;
}

/** The terminals' defaults. */
export const TERMINAL_DEFAULTS: Readonly<TerminalSettings> = Object.freeze({
  // 256 KiB.
  bufferBytes: 262_144,
  // 2 hours.
  dropAfterQuietMs: 7_200_000,
  heartbeatMs: 15_000,
  bodyLimit: '64kb',
});

/** Run upkeep: the running time limit, and pruning old runs' events. */
export interface RunSettings {
  /**
   * How long a run may stay `running` before the app stops it and fails it. Generous, because a `claude` or `opencode`
   * run can work for a long time on one turn (2 hours).
   */
  maxRunningMs: number;
  /** How often the app looks for runs past the time limit. */
  timeLimitCheckMs: number;
  /** How long a run's events are kept after it ended, in days. Its run, task and messages are kept for good. */
  keepEventsDays: number;
  /** How often the app deletes the events of runs that ended longer ago than that. */
  pruneEveryMs: number;
  /** How many events one delete takes, so a big prune never holds its locks long. */
  pruneBatchSize: number;
}

/** The run upkeep defaults. */
export const RUN_DEFAULTS: Readonly<RunSettings> = Object.freeze({
  // 2 hours.
  maxRunningMs: 7_200_000,
  timeLimitCheckMs: 60_000,
  keepEventsDays: 30,
  // 6 hours.
  pruneEveryMs: 21_600_000,
  pruneBatchSize: 5000,
});
