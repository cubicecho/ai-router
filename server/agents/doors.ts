import { errorMessage } from '@cubicecho/server-kit/graphql';
import { HttpStatus } from '@cubicecho/server-kit/http';
import { and, eq } from 'drizzle-orm';
import express, { type NextFunction, type Request, type Response, Router } from 'express';
import { z } from 'zod';
import { chatMessageSchema } from '../../protocol/worker.ts';
import { runs } from '../db/tables/runs.ts';
import { AGENTS_DOOR_DEFAULTS } from '../defaults.ts';
import { openEventStream } from '../http/event-stream.ts';
import { refuse } from '../models/failures.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
import { stopTask } from '../tasks/service.ts';
import { isUuid } from '../workers/uuid.ts';
import { type AnswerHead, answerHead, eventLine, STREAM_DONE } from './answer.ts';
import { findAgent, findAgentTask, listAgents } from './catalogue.ts';
import { AgentFailure, answerChat, callerGoneSignal, RUN_ID_HEADER, refusalOf, TASK_ID_HEADER } from './chat.ts';
import { FollowEnd, FollowUntil, followTask, latestRunOf } from './follow.ts';

// /agents: an OpenAI-shaped door for agents, whose stream also carries every run event as ai-router stores it, so an
// app runs no loop of its own and keeps the same events.

/** Where the agents door is mounted. */
export const AGENTS_PATH = '/agents';

/** body-parser's error types for a body over the limit, and one that is not JSON. */
const BodyError = { TooLarge: 'entity.too.large', NotJson: 'entity.parse.failed' } as const;

/** `POST /agents/chat/completions`: what the door reads of the body. The rest is OpenAI's, and left alone. */
const chatBodySchema = z.looseObject({
  model: z.string().min(1),
  messages: z.array(chatMessageSchema).min(1),
  stream: z.boolean().nullish(),
  tools: z.array(z.unknown()).nullish(),
});

/** `GET /agents/tasks/:id/events`: the run to follow, and the seq to start after. */
const eventsQuerySchema = z.object({
  run: z.string().optional(),
  after: z.coerce.number().int().min(0).default(0),
});

/**
 * Reads body-parser's error type off a thrown value.
 *
 * @param error - What was thrown.
 * @returns Its `type`, or undefined.
 */
function bodyErrorType(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'type' in error ? error.type : undefined;
}

/**
 * Answers 404 for a task the app doesn't have.
 *
 * @param response - The response.
 * @param taskId - The task, as the path said it.
 */
function unknownTask(response: Response, taskId: string): void {
  refuse(response, AgentFailure.NotFound, `There is no task ${taskId}.`);
}

/**
 * Builds the agents door.
 *
 * @param runtime - The runtime: the database, the live bus and the workers.
 * @returns The router, mounted at {@link AGENTS_PATH}: `GET /models`, `POST /chat/completions`,
 * `GET /tasks/:id/events` and `POST /tasks/:id/stop`, with OpenAI's error envelope on every refusal.
 */
export function createAgentDoors(runtime: TaskRuntime): Router {
  const router = Router();

  router.get('/models', async (_request, response) => {
    const agents = await listAgents(runtime.db);
    const data = agents.map((agent) => ({
      id: agent.name,
      object: 'model',
      created: 0,
      owned_by: agent.workspaceSlug,
    }));
    response.json({ object: 'list', data });
  });

  router.post(
    '/chat/completions',
    express.json({ limit: AGENTS_DOOR_DEFAULTS.bodyLimit }),
    async (request, response) => {
      const parsed = chatBodySchema.safeParse(request.body);
      if (!parsed.success) {
        const [issue] = parsed.error.issues;
        const param = issue?.path[0];
        const said = `The body is not a chat request: ${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`.trim();
        refuse(response, AgentFailure.BadRequest, said, typeof param === 'string' ? param : undefined);
        return;
      }
      const body = parsed.data;
      const hasTools = (body.tools?.length ?? 0) > 0;
      if (hasTools) {
        const said = "An agent's tools are its workspace's: send no tools.";
        refuse(response, AgentFailure.BadRequest, said, 'tools');
        return;
      }
      const agent = await findAgent(runtime.db, body.model);
      if (agent === undefined) {
        const said = `There is no agent "${body.model}". The agents are on GET ${AGENTS_PATH}/models.`;
        refuse(response, AgentFailure.ModelNotFound, said, 'model');
        return;
      }
      const call = {
        agent,
        model: body.model,
        messages: body.messages,
        isStream: body.stream === true,
        taskId: request.get(TASK_ID_HEADER),
      };
      await answerChat(runtime, call, response);
    },
  );

  router.get('/tasks/:id/events', async (request, response) => {
    const task = await findAgentTask(runtime.db, request.params.id);
    if (task === undefined) {
      unknownTask(response, request.params.id);
      return;
    }
    const query = eventsQuerySchema.safeParse(request.query);
    if (!query.success) {
      refuse(response, AgentFailure.BadRequest, '`after` is a seq: a whole number, 0 or more.', 'after');
      return;
    }
    const { run, after } = query.data;
    let runId: string | undefined;
    if (run === undefined) {
      runId = (await latestRunOf(runtime, task.id))?.id;
    } else {
      const [found] = isUuid(run)
        ? await runtime.db
            .select({ id: runs.id })
            .from(runs)
            .where(and(eq(runs.id, run), eq(runs.taskId, task.id)))
        : [];
      if (found === undefined) {
        refuse(response, AgentFailure.NotFound, `The task ${task.id} has no run ${run}.`, 'run');
        return;
      }
      runId = found.id;
    }

    response.setHeader(TASK_ID_HEADER, task.id);
    if (runId !== undefined) {
      response.setHeader(RUN_ID_HEADER, runId);
    }
    openEventStream(response, AGENTS_DOOR_DEFAULTS.heartbeatMs);
    let head: AnswerHead | undefined;
    const followed = await followTask(runtime, {
      taskId: task.id,
      workspaceId: task.workspaceId,
      until: FollowUntil.Run,
      ...(runId === undefined ? {} : { from: { runId, afterSeq: after } }),
      signal: callerGoneSignal(response),
      onRun: (id) => {
        head = answerHead(id, task.agent);
      },
      onEvent: (event) => {
        response.write(eventLine(event, head ?? answerHead(event.runId, task.agent)));
      },
    });
    response.end(followed.end === FollowEnd.Left ? undefined : STREAM_DONE);
  });

  router.post('/tasks/:id/stop', async (request, response) => {
    const task = await findAgentTask(runtime.db, request.params.id);
    if (task === undefined) {
      unknownTask(response, request.params.id);
      return;
    }
    try {
      await stopTask(runtime, task.id);
    } catch (error) {
      const refusal = refusalOf(error);
      if (refusal === undefined) {
        throw error;
      }
      refuse(response, refusal.failure, refusal.message);
      return;
    }
    response.status(HttpStatus.NoContent).end();
  });

  router.use((request: Request, response: Response) => {
    const said = `${request.method} ${request.originalUrl} is not served. ${AGENTS_PATH} serves GET /models, POST /chat/completions, GET /tasks/:id/events and POST /tasks/:id/stop.`;
    refuse(response, AgentFailure.NotFound, said);
  });

  router.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    const type = bodyErrorType(error);
    if (type === BodyError.TooLarge) {
      refuse(response, AgentFailure.PayloadTooLarge, `The body is over ${AGENTS_DOOR_DEFAULTS.bodyLimit}.`);
      return;
    }
    if (type === BodyError.NotJson) {
      refuse(response, AgentFailure.BadRequest, 'The body must be JSON.');
      return;
    }
    console.error(`[agents] the ${AGENTS_PATH} door failed: ${errorMessage(error)}`);
    if (response.headersSent) {
      response.destroy();
      return;
    }
    refuse(response, AgentFailure.Internal, 'The app failed to answer. Its log says why.');
  });

  return router;
}
