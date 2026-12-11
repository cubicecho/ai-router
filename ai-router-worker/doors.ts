import { setTimeout as delay } from 'node:timers/promises';
import {
  type Assignment,
  claimAnswerSchema,
  type Hello,
  type HelloAnswer,
  helloAnswerSchema,
  type RunEventsBatch,
  type RunFinish,
  WORKER_DOORS,
} from '../protocol/worker.ts';
import type { WorkerSettings } from './defaults.ts';

/** The status a claim answers when there is nothing to run. */
const NO_CONTENT = 204;
/** The status a run door answers when the app no longer has the run on this worker. */
const NOT_FOUND = 404;
const JSON_HEADERS = { 'content-type': 'application/json' };
const BYTES_HEADERS = { 'content-type': 'application/octet-stream' };

/** How the app took a run's report. */
export const Delivery = {
  /** It took it. */
  Taken: 'taken',
  /** It no longer has the run here (404): nothing more is sent for it. */
  RunGone: 'run-gone',
  /** It refused it, or it could not be reached; logged. */
  Lost: 'lost',
} as const;
export type Delivery = (typeof Delivery)[keyof typeof Delivery];

/** The app's worker doors, as calls. */
export interface Doors {
  /**
   * Says who the worker is.
   *
   * @param hello - The hello.
   * @returns The app's answer.
   * @throws When the app refuses it or can't be reached.
   */
  hello(hello: Hello): Promise<HelloAnswer>;
  /**
   * The channel's address.
   *
   * @param workerId - The id the hello answered.
   * @returns The full URL.
   */
  channelUrl(workerId: string): string;
  /**
   * Asks for one task to run.
   *
   * @param workerId - The id the hello answered.
   * @returns The assignment, its paths put under `appUrl`, or undefined when there is none.
   * @throws When the app refuses or can't be reached.
   */
  claim(workerId: string): Promise<Assignment | undefined>;
  /**
   * Sends a batch of a run's events, again after a network error.
   *
   * @param runId - The run.
   * @param batch - The events.
   * @returns How the app took them.
   */
  events(runId: string, batch: RunEventsBatch): Promise<Delivery>;
  /**
   * Sends how a run ended, again after a network error.
   *
   * @param runId - The run.
   * @param finish - How it ended.
   * @returns How the app took it.
   */
  finish(runId: string, finish: RunFinish): Promise<Delivery>;
  /**
   * Sends a chunk of a run's raw terminal output, once: a lost chunk is not sent again.
   *
   * @param runId - The run.
   * @param bytes - The output.
   * @returns How the app took it.
   */
  terminal(runId: string, bytes: Uint8Array): Promise<Delivery>;
  /**
   * Says a run's terminal closed: the Claude Code that printed under its id exited. Sent again after a network error.
   *
   * @param runId - The run whose id its output was last posted under.
   * @returns How the app took it.
   */
  terminalClosed(runId: string): Promise<Delivery>;
}

/**
 * Builds the calls to the app's worker doors.
 *
 * @param appUrl - The app, with no trailing slash.
 * @param settings - How often and how long to retry.
 * @param fetch - Makes the requests.
 * @returns The doors.
 */
export function createDoors(
  appUrl: string,
  settings: Pick<WorkerSettings, 'sendAttempts' | 'sendRetryMs'>,
  fetch: typeof globalThis.fetch,
): Doors {
  const post = (path: string, body: unknown): Promise<Response> =>
    fetch(`${appUrl}${path}`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });

  const deliver = async (what: string, path: string, body: unknown): Promise<Delivery> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const response = await post(path, body);
        await response.body?.cancel();
        if (response.status === NOT_FOUND) {
          return Delivery.RunGone;
        }
        if (!response.ok) {
          console.error(`[ai-router-worker] the app refused ${what}: ${response.status}`);
          return Delivery.Lost;
        }
        return Delivery.Taken;
      } catch (error) {
        if (attempt >= settings.sendAttempts) {
          console.error(`[ai-router-worker] could not send ${what}: ${String(error)}`);
          return Delivery.Lost;
        }
        await delay(settings.sendRetryMs);
      }
    }
  };

  return {
    hello: async (hello) => {
      const response = await post(WORKER_DOORS.hello(), hello);
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`the app refused the hello: ${response.status}`);
      }
      return helloAnswerSchema.parse(await response.json());
    },
    channelUrl: (workerId) => `${appUrl}${WORKER_DOORS.channel(workerId)}`,
    claim: async (workerId) => {
      const response = await post(WORKER_DOORS.claim(workerId), {});
      if (response.status === NO_CONTENT) {
        await response.body?.cancel();
        return undefined;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`the app refused the claim: ${response.status}`);
      }
      const { modelsPath, mcpPath, ...answer } = claimAnswerSchema.parse(await response.json());
      return { ...answer, modelsUrl: `${appUrl}${modelsPath}`, mcpUrl: `${appUrl}${mcpPath}` };
    },
    events: (runId, batch) =>
      deliver(`${batch.events.length} of run ${runId}'s events`, WORKER_DOORS.events(runId), batch),
    finish: (runId, finish) => deliver(`run ${runId}'s finish`, WORKER_DOORS.finish(runId), finish),
    terminal: async (runId, bytes) => {
      try {
        const response = await fetch(`${appUrl}${WORKER_DOORS.terminal(runId)}`, {
          method: 'POST',
          headers: BYTES_HEADERS,
          // A copy over a plain ArrayBuffer: fetch's BodyInit takes no Uint8Array over a SharedArrayBuffer.
          body: new Uint8Array(bytes),
        });
        await response.body?.cancel();
        if (response.status === NOT_FOUND) {
          return Delivery.RunGone;
        }
        return response.ok ? Delivery.Taken : Delivery.Lost;
      } catch {
        // Terminal output is for people watching: a chunk lost on the way is not worth a retry or a log line each.
        return Delivery.Lost;
      }
    },
    terminalClosed: (runId) => deliver(`that run ${runId}'s terminal closed`, WORKER_DOORS.terminalClosed(runId), {}),
  };
}
