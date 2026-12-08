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
  /** How long connecting to the space's MCP door and listing its tools may take. */
  mcpConnectTimeoutMs: number;
}

export const AGENT_CORE_HARNESS_DEFAULTS: Readonly<AgentCoreHarnessSettings> = Object.freeze({
  maxToolIterations: 50,
  maxRetries: 2,
  maxTokens: 0,
  temperature: 0.2,
  mcpConnectTimeoutMs: 30_000,
});
