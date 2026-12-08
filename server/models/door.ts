import { errorMessage } from '@cubicecho/server-kit/graphql';
import { eq } from 'drizzle-orm';
import express, {
  type Response as ExpressResponse,
  type NextFunction,
  type Request,
  type RequestHandler,
  Router,
} from 'express';
import type { DB } from '../db/client.ts';
import { type Space, spaces } from '../db/tables/spaces.ts';
import { MODELS_DOOR_DEFAULTS } from '../defaults.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { DoorFailure, refuse } from './failures.ts';
import { forwardToProvider } from './forward.ts';
import { findProviderModel, listOfferedModels, modelName } from './offered-models.ts';
import { relayAnswer } from './relay.ts';

// A space's /v1: OpenAI's chat completions and model list, for apps. A provider model (`<provider>/<model>`) goes
// straight to its provider; any other name is asked of the runners, through the `RunnerChat` the tasks plug in.

/** The runners a space offers as models, and how a chat call reaches one. The tasks implement it. */
export interface RunnerChat {
  /** The runners a space offers as models on /v1/models: `{ id, ownedBy: 'ai-router' }`. */
  listRunnerModels(spaceSlug: string): Promise<Array<{ id: string }>>;
  /**
   * Answers a chat completion whose `model` is a runner name or `agent`: makes or continues a task (taskId from
   * `X-Task-Id`), waits for its run, and returns an OpenAI chat completion (non-streamed) or a stream of chunks.
   * Returns undefined when `model` names no runner, so the door answers 404 model_not_found.
   */
  complete(input: {
    spaceSlug: string;
    model: string;
    taskId: string | null;
    body: unknown;
    signal: AbortSignal;
  }): Promise<Response | undefined>;
}

/** What the models door talks to. */
export interface ModelsDoorDeps {
  db: DB;
  /** Opens providers' keys. */
  box: SecretBox;
  /** The runners, when the tasks are wired in. Without it, every name but a provider model is 404. */
  runnerChat?: RunnerChat;
}

/** The header that names the task a runner call continues. */
export const TASK_ID_HEADER = 'x-task-id';
/** The `owned_by` of a runner on /v1/models. */
const RUNNER_OWNER = 'ai-router';
/** body-parser's error types for a body over the limit, and one that is not JSON. */
const BodyError = { TooLarge: 'entity.too.large', NotJson: 'entity.parse.failed' } as const;

/** A chat body: a JSON object that names a model. */
type ChatBody = Record<string, unknown> & { model: string };

/**
 * Tells whether a parsed body names a model.
 *
 * @param body - The parsed request body.
 * @returns True for a JSON object whose `model` is a string that is not empty.
 */
function isChatBody(body: unknown): body is ChatBody {
  const isObject = typeof body === 'object' && body !== null && !Array.isArray(body);
  return isObject && 'model' in body && typeof body.model === 'string' && body.model !== '';
}

/**
 * OpenAI's model object.
 *
 * @param id - The name a caller sends as `model`.
 * @param ownedBy - The provider's name, or `ai-router` for a runner.
 * @returns The object.
 */
function modelObject(id: string, ownedBy: string): Record<string, unknown> {
  return { id, object: 'model', created: 0, owned_by: ownedBy };
}

/**
 * An abort signal that fires when the caller goes away before its answer is sent.
 *
 * @param response - The caller's response.
 * @returns The signal.
 */
function callerGoneSignal(response: ExpressResponse): AbortSignal {
  const gone = new AbortController();
  response.on('close', () => {
    if (!response.writableFinished) {
      gone.abort();
    }
  });
  return gone.signal;
}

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
 * Builds a space's `/v1`, mounted under `/s/:space`.
 *
 * @param deps - The database, the box that opens providers' keys, and the runners when they are wired.
 * @returns The router: `GET /models` and `POST /chat/completions`, with OpenAI's error envelope on every refusal.
 */
export function createModelsDoor({ db, box, runnerChat }: ModelsDoorDeps): Router {
  const router = Router({ mergeParams: true });

  /**
   * Runs a handler for a space that exists, and answers 404 for one that doesn't.
   *
   * @param handler - What to do with the space.
   * @returns The Express handler.
   */
  const inSpace =
    (handler: (space: Space, request: Request, response: ExpressResponse) => Promise<void>): RequestHandler =>
    async (request, response) => {
      const slug = String(request.params.space);
      const [space] = await db.select().from(spaces).where(eq(spaces.slug, slug));
      if (space === undefined) {
        refuse(response, DoorFailure.NotFound, `There is no space "${slug}".`);
        return;
      }
      await handler(space, request, response);
    };

  router.get(
    '/models',
    inSpace(async (space, _request, response) => {
      const offered = await listOfferedModels(db, space.id);
      const runners = (await runnerChat?.listRunnerModels(space.slug)) ?? [];
      const data = [
        ...offered.map((model) => modelObject(modelName(model), model.provider)),
        ...runners.map((runner) => modelObject(runner.id, RUNNER_OWNER)),
      ];
      response.json({ object: 'list', data });
    }),
  );

  router.post(
    '/chat/completions',
    express.json({ limit: MODELS_DOOR_DEFAULTS.bodyLimit }),
    inSpace(async (space, request, response) => {
      const body: unknown = request.body;
      if (!isChatBody(body)) {
        const said = 'The body must be a JSON object with a "model" string: <provider>/<model>, or a runner.';
        refuse(response, DoorFailure.BadRequest, said, 'model');
        return;
      }
      const callerGone = callerGoneSignal(response);
      const providerModel = await findProviderModel(db, space.id, body.model);
      if (providerModel !== undefined) {
        if (!providerModel.isOffered) {
          const said = `Space "${space.slug}" does not offer "${body.model}". Its models are on GET /models.`;
          refuse(response, DoorFailure.NotOffered, said, 'model');
          return;
        }
        await forwardToProvider({ ...providerModel, body, accept: request.get('accept'), box, callerGone }, response);
        return;
      }
      const taskId = request.get(TASK_ID_HEADER) ?? null;
      const call = { spaceSlug: space.slug, model: body.model, taskId, body, signal: callerGone };
      const answer = await runnerChat?.complete(call);
      if (answer === undefined) {
        const said = `The model "${body.model}" does not exist in space "${space.slug}". Its models are on GET /models.`;
        refuse(response, DoorFailure.ModelNotFound, said, 'model');
        return;
      }
      await relayAnswer(answer, response);
    }),
  );

  router.use((request: Request, response: ExpressResponse) => {
    const said = `${request.method} ${request.originalUrl} is not served. /v1 serves GET /models and POST /chat/completions.`;
    refuse(response, DoorFailure.NotFound, said);
  });

  router.use((error: unknown, _request: Request, response: ExpressResponse, _next: NextFunction) => {
    const type = bodyErrorType(error);
    if (type === BodyError.TooLarge) {
      refuse(response, DoorFailure.PayloadTooLarge, `The body is over ${MODELS_DOOR_DEFAULTS.bodyLimit}.`);
      return;
    }
    if (type === BodyError.NotJson) {
      refuse(response, DoorFailure.BadRequest, 'The body must be JSON.');
      return;
    }
    console.error(`[models] the /v1 door failed: ${errorMessage(error)}`);
    if (response.headersSent) {
      response.destroy();
      return;
    }
    refuse(response, DoorFailure.Internal, 'The app failed to answer. Its log says why.');
  });

  return router;
}
