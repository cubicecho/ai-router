// Every value someone might tune in the worker, as plain data. Nothing here computes, reads the environment or imports.

/** How the worker keeps its channel to the app and reports its runs. */
export interface WorkerSettings {
  /** The first wait before dialling the app again after the channel dropped. */
  reconnectMinMs: number;
  /** The longest wait between two dials: each failed dial doubles the wait, up to it. */
  reconnectMaxMs: number;
  /** How long the channel may carry nothing, a heartbeat included, before it counts as dead. */
  silentChannelMs: number;
  /** The most events sent in one request. */
  eventBatchSize: number;
  /** How long an event waits for others to join its batch. */
  eventFlushMs: number;
  /** How many times a run's events or its finish are sent before the worker gives up on network errors. */
  sendAttempts: number;
  /** The wait between two of those attempts. */
  sendRetryMs: number;
  /** How long a run's child gets after SIGTERM before it is killed. */
  killGraceMs: number;
  /** How long a stopping worker waits for its runs to be finished before it exits anyway. */
  stopDeadlineMs: number;
  /** Runs at once, when `WORKER_MAX_RUNS` is not set. */
  maxRuns: number;
}

export const WORKER_DEFAULTS: Readonly<WorkerSettings> = Object.freeze({
  reconnectMinMs: 1_000,
  reconnectMaxMs: 30_000,
  silentChannelMs: 45_000,
  eventBatchSize: 50,
  eventFlushMs: 100,
  sendAttempts: 5,
  sendRetryMs: 1_000,
  killGraceMs: 2_000,
  stopDeadlineMs: 8_000,
  maxRuns: 1,
});

/** How the `agent-core` harness runs its loop. */
export interface AgentCoreHarnessSettings {
  /** How many turns one run may take before it fails. */
  maxToolIterations: number;
  /** How many times a lost model request is sent again. */
  maxRetries: number;
  /** The reply's ceiling in tokens; 0 sends none. */
  maxTokens: number;
  /** The sampling temperature. */
  temperature: number;
  /** How long connecting to the workspace's MCP door and listing its tools may take. */
  mcpConnectTimeoutMs: number;
}

export const AGENT_CORE_HARNESS_DEFAULTS: Readonly<AgentCoreHarnessSettings> = Object.freeze({
  maxToolIterations: 50,
  maxRetries: 2,
  maxTokens: 0,
  temperature: 0.2,
  mcpConnectTimeoutMs: 30_000,
});

/** How the `claude` harness drives Claude Code in its terminal. */
export interface ClaudeHarnessSettings {
  /** The models the worker offers on `claude`, passed to `--model`. */
  models: readonly string[];
  /** The terminal's width in columns until someone attached resizes it. */
  cols: number;
  /** The terminal's height in rows until someone attached resizes it. */
  rows: number;
  /**
   * The permission mode Claude Code runs in, when `WORKER_CLAUDE_PERMISSION_MODE` is not set: edits in the task's
   * folder and the workspace's tools go ahead, and anything else asks a person, which ends the run `needs_you`.
   */
  permissionMode: string;
  /** How long the terminal must be quiet after SessionStart before the task is pasted in. */
  readyQuietMs: number;
  /** How long to wait for SessionStart before pasting the task in anyway, once the terminal is quiet. */
  sessionStartTimeoutMs: number;
  /** How long after a paste Enter is pressed: Claude Code drops a key that arrives in the same chunk as the paste. */
  pasteEnterDelayMs: number;
  /** How long to wait for UserPromptSubmit after pressing Enter before pressing it once more. */
  submitRetryMs: number;
  /** How often the transcript is read for new lines while a turn runs, between hooks. */
  transcriptPollMs: number;
  /** How long a run's terminal output waits for more before it is posted. */
  terminalFlushMs: number;
  /** The most terminal output posted in one request. */
  terminalChunkBytes: number;
  /**
   * How long Claude Code is kept open after a run ends with no later run of its task in it, when
   * `WORKER_CLAUDE_IDLE_CLOSE_MS` is not set. A person's keys while attached restart the wait.
   */
  idleCloseMs: number;
  /**
   * The most Claude Codes kept open with no run in them, when `WORKER_CLAUDE_MAX_KEPT_SESSIONS` is not set: one more
   * stops the one that has waited longest.
   */
  maxKeptSessions: number;
  /** How long Claude Code gives the hook script, in seconds as its settings take it. */
  hookTimeoutSeconds: number;
}

export const CLAUDE_HARNESS_DEFAULTS: Readonly<ClaudeHarnessSettings> = Object.freeze({
  models: Object.freeze(['sonnet', 'opus', 'haiku']),
  cols: 120,
  rows: 40,
  permissionMode: 'acceptEdits',
  readyQuietMs: 400,
  sessionStartTimeoutMs: 30_000,
  pasteEnterDelayMs: 150,
  submitRetryMs: 3_000,
  transcriptPollMs: 500,
  terminalFlushMs: 50,
  terminalChunkBytes: 16_384,
  idleCloseMs: 3_600_000,
  maxKeptSessions: 4,
  hookTimeoutSeconds: 10,
});

/** How the `opencode` harness runs `opencode serve` and drives its sessions. */
export interface OpenCodeHarnessSettings {
  /** How long `opencode serve` may take to say where it listens and answer `/api/info`. */
  readyTimeoutMs: number;
  /** How long a stopped run waits for opencode to say its session was interrupted before it ends anyway. */
  interruptWaitMs: number;
  /** How many of a session's messages are read per page at a run's end. */
  messagePageSize: number;
  /** The attached terminal's width in columns until someone attached resizes it. */
  cols: number;
  /** The attached terminal's height in rows until someone attached resizes it. */
  rows: number;
  /** How long a run's terminal output waits for more before it is posted. */
  terminalFlushMs: number;
  /** The most terminal output posted in one request. */
  terminalChunkBytes: number;
}

export const OPENCODE_HARNESS_DEFAULTS: Readonly<OpenCodeHarnessSettings> = Object.freeze({
  readyTimeoutMs: 30_000,
  interruptWaitMs: 5_000,
  messagePageSize: 100,
  cols: 120,
  rows: 40,
  terminalFlushMs: 50,
  terminalChunkBytes: 16_384,
});
