import { HttpStatus } from '@cubicecho/server-kit/http';
import { eq } from 'drizzle-orm';
import express, { type Response, Router } from 'express';
import {
  type ChannelMessage,
  helloSchema,
  runEventsBatchSchema,
  runFinishSchema,
  WORKERS_PATH,
} from '../../protocol/worker.ts';
import { runs } from '../db/tables/runs.ts';
import { workers } from '../db/tables/workers.ts';
import { openEventStream } from '../http/event-stream.ts';
import { readBody } from '../http/read-body.ts';
import { addRunEvents, finishRun } from '../runs/report.ts';
import { claimTask } from '../tasks/claim.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
import { markSeen, takeHello } from './hello.ts';
import { isUuid } from './uuid.ts';

export { WORKERS_PATH };

/**
 * Answers 404 for a run door's run that isn't open (or, for terminal output, that doesn't exist), which tells the
 * worker to stop sending for it.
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
 * finish, terminal output and terminal closing. No auth, as in the rest of the MVP.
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
    openEventStream(response, runtime.workerSettings.heartbeatMs);
    const disconnect = runtime.workers.connect(workerId, {
      send: (message) => writeMessage(response, message),
      close: () => response.end(),
    });
    response.on('close', () => {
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

  // Raw terminal bytes, one chunk a request or a streaming body, kept for Attach and relayed to whoever is attached.
  // A finished run's too: Claude Code stays open after a run, under the id of the run that left it.
  router.post('/runs/:runId/terminal', async (request, response) => {
    const { runId } = request.params;
    const [run] = isUuid(runId)
      ? await runtime.db.select({ taskId: runs.taskId }).from(runs).where(eq(runs.id, runId))
      : [];
    if (run === undefined) {
      request.resume();
      runGone(response);
      return;
    }
    for await (const chunk of request) {
      runtime.terminals.write(runId, run.taskId, new Uint8Array(chunk as Buffer));
    }
    response.status(HttpStatus.NoContent).end();
  });

  // The Claude Code that printed under the run's id exited: Attach goes from its task.
  router.post('/runs/:runId/terminal/closed', json, async (request, response) => {
    const { runId } = request.params;
    const [run] = isUuid(runId) ? await runtime.db.select({ id: runs.id }).from(runs).where(eq(runs.id, runId)) : [];
    if (run === undefined) {
      runGone(response);
      return;
    }
    runtime.terminals.close(runId);
    response.status(HttpStatus.NoContent).end();
  });

  return router;
}
