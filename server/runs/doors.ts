import { HttpStatus } from '@cubicecho/server-kit/http';
import { eq } from 'drizzle-orm';
import express, { type Response, Router } from 'express';
import { z } from 'zod';
import { type ChannelMessage, ChannelMessageType } from '../../protocol/worker.ts';
import { runs } from '../db/tables/runs.ts';
import { openEventStream } from '../http/event-stream.ts';
import { readBody } from '../http/read-body.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
import { isUuid } from '../workers/uuid.ts';

/** Where Attach is mounted. */
export const RUNS_PATH = '/runs';

/** `POST /runs/:runId/keys`: raw keystrokes. */
const keysSchema = z.object({ data: z.base64().min(1) });

/** `POST /runs/:runId/resize`: the attached terminal's size. */
const resizeSchema = z.object({ cols: z.int().positive(), rows: z.int().positive() });

/**
 * Finds a run's worker.
 *
 * @param runtime - The runtime.
 * @param runId - The run, as the path said it.
 * @returns The run, with the worker that claimed it (null once that worker is deleted), or undefined when there is none.
 */
async function findRun(runtime: TaskRuntime, runId: string): Promise<{ workerId: string | null } | undefined> {
  if (!isUuid(runId)) {
    return undefined;
  }
  const [run] = await runtime.db.select({ workerId: runs.workerId }).from(runs).where(eq(runs.id, runId));
  return run;
}

/**
 * Answers 404 for a run the app doesn't have.
 *
 * @param response - The response.
 */
function unknownRun(response: Response): void {
  response.status(HttpStatus.NotFound).json({ error: 'The app has no run with that id.' });
}

/**
 * Sends a message to the worker that ran a run, answering 204, 404 for an unknown run, or 409 when its worker is
 * offline.
 *
 * @param runtime - The runtime.
 * @param runId - The run.
 * @param message - The message.
 * @param response - Where the answer goes.
 */
async function sendToRunWorker(
  runtime: TaskRuntime,
  runId: string,
  message: ChannelMessage,
  response: Response,
): Promise<void> {
  const run = await findRun(runtime, runId);
  if (run === undefined) {
    unknownRun(response);
    return;
  }
  const isSent = run.workerId !== null && runtime.workers.send(run.workerId, message);
  if (!isSent) {
    response.status(HttpStatus.Conflict).json({ error: "The run's worker is offline." });
    return;
  }
  response.status(HttpStatus.NoContent).end();
}

/**
 * Attach: a run's terminal, live, and the keys and size of whoever is attached. A run's terminal outlives the run
 * (its worker keeps Claude Code open for the task's next run), so each door takes a finished run too. No auth, as in the rest of the MVP.
 *
 * @param runtime - The runtime: the terminal buffers and the open channels.
 * @returns The router, mounted at {@link RUNS_PATH}.
 */
export function createRunDoors(runtime: TaskRuntime): Router {
  const router = Router();
  const json = express.json({ limit: runtime.terminalSettings.bodyLimit });

  // SSE: each event's data is one base64 chunk. The buffer's chunks first, then live ones.
  router.get('/:runId/terminal', async (request, response) => {
    const { runId } = request.params;
    if ((await findRun(runtime, runId)) === undefined) {
      unknownRun(response);
      return;
    }
    openEventStream(response, runtime.terminalSettings.heartbeatMs);
    const detach = runtime.terminals.follow(runId, {
      data: (bytes) => response.write(`data: ${Buffer.from(bytes).toString('base64')}\n\n`),
      end: () => response.end(),
    });
    response.on('close', detach);
  });

  router.post('/:runId/keys', json, async (request, response) => {
    const keys = readBody(keysSchema, request, response);
    if (keys === undefined) {
      return;
    }
    const { runId } = request.params;
    await sendToRunWorker(runtime, runId, { type: ChannelMessageType.Keys, runId, data: keys.data }, response);
  });

  router.post('/:runId/resize', json, async (request, response) => {
    const size = readBody(resizeSchema, request, response);
    if (size === undefined) {
      return;
    }
    const { runId } = request.params;
    await sendToRunWorker(runtime, runId, { type: ChannelMessageType.Resize, runId, ...size }, response);
  });

  return router;
}
