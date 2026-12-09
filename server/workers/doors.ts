import { HttpStatus } from '@cubicecho/server-kit/http';
import { and, eq, isNull } from 'drizzle-orm';
import express, { type Request, type Response, Router } from 'express';
import type { z } from 'zod';
import {
  type ChannelMessage,
  helloSchema,
  runEventsBatchSchema,
  runFinishSchema,
  WORKERS_PATH,
} from '../../protocol/worker.ts';
import { runs } from '../db/tables/runs.ts';
import { workers } from '../db/tables/workers.ts';
import { addRunEvents, finishRun } from '../runs/report.ts';
import { claimTask } from '../tasks/claim.ts';
import { topics } from '../tasks/live.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
import { markSeen, takeHello } from './hello.ts';
import { isUuid } from './uuid.ts';

export { WORKERS_PATH };

/** The heartbeat an open channel gets: an SSE comment, which the worker reads as a sign of life. */
const HEARTBEAT = ': ping\n\n';

/**
 * Reads a request's body with a schema, answering 400 when it doesn't fit.
 *
 * @param schema - The schema.
 * @param request - The request.
 * @param response - Where a refusal goes.
 * @returns The body, or undefined once it has answered 400.
 */
function readBody<Schema extends z.ZodType>(
  schema: Schema,
  request: Request,
  response: Response,
): z.infer<Schema> | undefined {
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) {
    response.status(HttpStatus.BadRequest).json({ error: parsed.error.message });
    return undefined;
  }
  return parsed.data;
}

/**
 * Answers 404 for a run door's run that isn't open, which tells the worker to stop sending for it.
 *
 * @param response - The response.
 */
function runGone(response: Response): void {
  response.status(HttpStatus.NotFound).json({ error: 'The app has no open run with that id.' });
}

/**
 * Answers 404 for a worker the app doesn't know.
 *
 * @param response - The response.
 */
function unknownWorker(response: Response): void {
  response.status(HttpStatus.NotFound).json({ error: 'Unknown worker: say hello first.' });
}

/**
 * Writes one channel message as an SSE event.
 *
 * @param response - The open channel.
 * @param message - The message.
 */
function writeMessage(response: Response, message: ChannelMessage): void {
  response.write(`data: ${JSON.stringify(message)}\n\n`);
}

/**
 * The doors workers dial in through (`_agents/design/worker-protocol.md`): hello, channel, claim, and a run's events,
 * finish and terminal output. No auth, as in the rest of the MVP.
 *
 * @param runtime - The runtime the doors act on.
 * @returns The router, mounted at {@link WORKERS_PATH}.
 */
export function createWorkerDoors(runtime: TaskRuntime): Router {
  const router = Router();
  const json = express.json({ limit: runtime.workerSettings.bodyLimit });

  router.post('/hello', json, async (request, response) => {
    const hello = readBody(helloSchema, request, response);
    if (hello === undefined) {
      return;
    }
    const workerId = await takeHello(runtime, hello);
    response.json({ workerId });
  });

  router.get('/:workerId/channel', async (request, response) => {
    const { workerId } = request.params;
    const [worker] = isUuid(workerId)
      ? await runtime.db.select({ id: workers.id }).from(workers).where(eq(workers.id, workerId))
      : [];
    if (worker === undefined) {
      unknownWorker(response);
      return;
    }
    response.writeHead(HttpStatus.Ok, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      // A proxy that buffers would hold the heartbeat back.
      'x-accel-buffering': 'no',
    });
    response.write(': open\n\n');
    const disconnect = runtime.workers.connect(workerId, {
      send: (message) => writeMessage(response, message),
      close: () => response.end(),
    });
    const heartbeat = setInterval(() => response.write(HEARTBEAT), runtime.workerSettings.heartbeatMs);
    response.on('close', () => {
      clearInterval(heartbeat);
      disconnect();
      markSeen(runtime, workerId).catch(() => undefined);
    });
    await markSeen(runtime, workerId);
  });

  router.post('/:workerId/claim', async (request, response) => {
    const { workerId } = request.params;
    if (!isUuid(workerId)) {
      unknownWorker(response);
      return;
    }
    const assignment = await claimTask(runtime, workerId);
    if (assignment === undefined) {
      response.status(HttpStatus.NoContent).end();
      return;
    }
    response.json(assignment);
  });

  router.post('/runs/:runId/events', json, async (request, response) => {
    const batch = readBody(runEventsBatchSchema, request, response);
    if (batch === undefined) {
      return;
    }
    const { runId } = request.params;
    const isTaken = isUuid(runId) && (await addRunEvents(runtime, runId, batch));
    if (!isTaken) {
      runGone(response);
      return;
    }
    response.status(HttpStatus.NoContent).end();
  });

  router.post('/runs/:runId/finish', json, async (request, response) => {
    const finish = readBody(runFinishSchema, request, response);
    if (finish === undefined) {
      return;
    }
    const { runId } = request.params;
    const isTaken = isUuid(runId) && (await finishRun(runtime, runId, finish));
    if (!isTaken) {
      runGone(response);
      return;
    }
    response.status(HttpStatus.NoContent).end();
  });

  // Step 4: raw terminal bytes, one chunk a request or a streaming body, relayed live to whoever follows the run.
  // Nothing keeps them; the browser's side is a later step's.
  router.post('/runs/:runId/terminal', async (request, response) => {
    const { runId } = request.params;
    const [run] = isUuid(runId)
      ? await runtime.db
          .select({ id: runs.id })
          .from(runs)
          .where(and(eq(runs.id, runId), isNull(runs.endedAt)))
      : [];
    if (run === undefined) {
      request.resume();
      runGone(response);
      return;
    }
    const topic = topics.terminalOf(runId);
    for await (const chunk of request) {
      runtime.live.publish(topic, new Uint8Array(chunk as Buffer));
    }
    response.status(HttpStatus.NoContent).end();
  });

  return router;
}
