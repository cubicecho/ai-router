import { errorMessage } from '@cubicecho/agent-core';
import { type ChannelMessage, ChannelMessageType, type Hello, RunError } from '../protocol/worker.ts';
import { type Channel, openChannel } from './channel.ts';
import type { WorkerConfig } from './config.ts';
import {
  CLAUDE_HARNESS_DEFAULTS,
  type ClaudeHarnessSettings,
  OPENCODE_HARNESS_DEFAULTS,
  type OpenCodeHarnessSettings,
  WORKER_DEFAULTS,
  type WorkerSettings,
} from './defaults.ts';
import { createDoors } from './doors.ts';
import { createRunHost } from './runs.ts';

/** What the worker talks to besides its config. Tests pass stand-ins. */
export interface WorkerDeps {
  /**
   * Makes every request to the app.
   *
   * @defaultValue `globalThis.fetch`
   */
  fetch?: typeof globalThis.fetch;
  /** Settings that replace `WORKER_DEFAULTS`. */
  settings?: Partial<WorkerSettings>;
  /** Settings that replace `CLAUDE_HARNESS_DEFAULTS`. */
  claudeSettings?: Partial<ClaudeHarnessSettings>;
  /** Settings that replace `OPENCODE_HARNESS_DEFAULTS`. */
  opencodeSettings?: Partial<OpenCodeHarnessSettings>;
}

/** A worker that is running. */
export interface RunningWorker {
  /**
   * Names the runs it holds now.
   *
   * @returns Their ids.
   */
  runs(): string[];
  /**
   * Stops it: drops the channel, kills every run's child and finishes each run as `failed`, and stops every Claude
   * Code it kept open and its `opencode serve`.
   *
   * @returns Resolves once that is done, or the stop deadline passed.
   */
  stop(): Promise<void>;
}

/**
 * Starts a worker: it says hello, holds its channel open, and claims tasks while it is under its limit.
 *
 * @param config - The app, who the worker is, and what it runs.
 * @param [deps] - Stand-ins for what it talks to, and settings.
 * @returns The running worker.
 */
export function startWorker(config: WorkerConfig, deps: WorkerDeps = {}): RunningWorker {
  const { fetch = globalThis.fetch } = deps;
  const settings = { ...WORKER_DEFAULTS, ...deps.settings };
  const doors = createDoors(config.appUrl, settings, fetch);
  let workerId: string | undefined;
  let isStopping = false;
  let claiming: Promise<void> | undefined;
  let isClaimWanted = false;

  const claimWhileFree = async (): Promise<void> => {
    do {
      isClaimWanted = false;
      while (!isStopping && workerId !== undefined && runs.ids().length < config.maxRuns) {
        const assignment = await doors.claim(workerId);
        if (assignment === undefined) {
          break;
        }
        runs.start(assignment);
      }
    } while (isClaimWanted);
  };

  /** Claims tasks until the worker is full or the app has none; a call while claiming claims again after. */
  const claim = (): void => {
    if (claiming !== undefined) {
      isClaimWanted = true;
      return;
    }
    claiming = claimWhileFree()
      .catch((error) => console.error(`[ai-router-worker] could not claim a task: ${errorMessage(error)}`))
      .finally(() => {
        claiming = undefined;
      });
  };

  const claude =
    config.claude === null
      ? null
      : {
          command: config.claude.command,
          permissionMode: config.claude.permissionMode,
          settings: {
            ...CLAUDE_HARNESS_DEFAULTS,
            ...config.claude.kept,
            ...deps.claudeSettings,
          },
        };
  const opencode =
    config.opencode === null
      ? null
      : {
          command: config.opencode.command,
          settings: { ...OPENCODE_HARNESS_DEFAULTS, ...config.opencode.kept, ...deps.opencodeSettings },
        };
  const runs = createRunHost({
    doors,
    root: config.root,
    localServers: config.localServers,
    claude,
    opencode,
    onFree: claim,
    settings,
  });

  const hello = async (): Promise<string> => {
    const said: Hello = {
      name: config.name,
      machine: config.machine,
      version: config.version,
      harnesses: config.harnesses,
      workspaces: config.workspaces,
      maxConcurrentRuns: config.maxRuns,
      runs: runs.ids(),
      localServers: config.localServers.map((server) => server.id),
    };
    const answer = await doors.hello(said);
    workerId = answer.workerId;
    return doors.channelUrl(answer.workerId);
  };

  const onMessage = (message: ChannelMessage): void => {
    if (message.type === ChannelMessageType.Wake) {
      claim();
    } else if (message.type === ChannelMessageType.Input) {
      runs.input(message.runId, message.text);
    } else if (message.type === ChannelMessageType.Cancel) {
      runs.cancel(message.runId, RunError.Cancelled);
    } else if (message.type === ChannelMessageType.Release) {
      runs.release(message.runId);
    } else if (message.type === ChannelMessageType.Keys) {
      runs.keys(message.runId, Buffer.from(message.data, 'base64'));
    } else if (message.type === ChannelMessageType.Resize) {
      runs.resize(message.runId, message.cols, message.rows);
    }
  };

  const channel: Channel = openChannel({
    hello,
    onOpen: () => {
      console.log(`[ai-router-worker] connected to ${config.appUrl} as ${config.name} (${workerId})`);
      claim();
    },
    onMessage,
    fetch,
    settings,
  });

  return {
    runs: () => runs.ids(),
    stop: async () => {
      isStopping = true;
      await channel.close();
      await runs.stop();
    },
  };
}
