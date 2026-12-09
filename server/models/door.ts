import { errorMessage } from '@cubicecho/server-kit/graphql';
import express, { type Response as ExpressResponse, type NextFunction, type Request, Router } from 'express';
import type { DB } from '../db/client.ts';
import { MODELS_DOOR_DEFAULTS, type ModelsDoorSettings } from '../defaults.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { DoorFailure, refuse } from './failures.ts';
import { forwardToProvider } from './forward.ts';
import { findProviderModel, listProviderModels } from './provider-models.ts';

// The app's /v1: OpenAI's chat completions and model list, for apps. Every model is `<provider>/<model>`, and a call
// goes straight to its provider.

/**
 * The runners a workspace offered as models on `/s/<workspace>/v1`, and how a chat call reached one.
 *
 * @deprecated The door no longer uses it. It stays only for `server/tasks/door-hooks.ts`, until `/agents` takes the
 * runner chat over; delete it then.
 */
export interface RunnerChat {
  listRunnerModels(workspaceSlug: string): Promise<Array<{ id: string }>>;
  complete(input: {
    workspaceSlug: string;
    model: string;
    taskId: string | null;
    body: unknown;
    signal: AbortSignal;
  }): Promise<Response | undefined>;
}

/** Where the models door is mounted. */
export const MODELS_PATH = '/v1';

/** What the models door talks to. */
export interface ModelsDoorDeps {
  db: DB;
  /** Opens providers' keys. */
  box: SecretBox;
}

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
 * @param ownedBy - The provider's name.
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
 * Builds the app's `/v1`, mounted at {@link MODELS_PATH}.
 *
 * @param deps - The database, and the box that opens providers' keys.
 * @param overrides - The door's settings, for a test.
 * @returns The router: `GET /models` and `POST /chat/completions`, with OpenAI's error envelope on every refusal.
 */
export function createModelsDoor({ db, box }: ModelsDoorDeps, overrides: Partial<ModelsDoorSettings> = {}): Router {
  const { bodyLimit, listTimeoutSeconds } = { ...MODELS_DOOR_DEFAULTS, ...overrides };
  const router = Router();

  router.get('/models', async (_request, response) => {
    const models = await listProviderModels(db, box, listTimeoutSeconds);
    const data = models.map(({ id, ownedBy }) => modelObject(id, ownedBy));
    response.json({ object: 'list', data });
  });

  router.post('/chat/completions', express.json({ limit: bodyLimit }), async (request, response) => {
    const body: unknown = request.body;
    if (!isChatBody(body)) {
      const said = 'The body must be a JSON object with a "model" string: <provider>/<model>.';
      refuse(response, DoorFailure.BadRequest, said, 'model');
      return;
    }
    const providerModel = await findProviderModel(db, body.model);
    if (providerModel === undefined) {
      const said = `The model "${body.model}" is no <provider>/<model> of a known provider. The models are on GET /v1/models.`;
      refuse(response, DoorFailure.ModelNotFound, said, 'model');
      return;
    }
    const callerGone = callerGoneSignal(response);
    await forwardToProvider({ ...providerModel, body, accept: request.get('accept'), box, callerGone }, response);
  });

  router.use((request: Request, response: ExpressResponse) => {
    const said = `${request.method} ${request.originalUrl} is not served. /v1 serves GET /models and POST /chat/completions.`;
    refuse(response, DoorFailure.NotFound, said);
  });

  router.use((error: unknown, _request: Request, response: ExpressResponse, _next: NextFunction) => {
    const type = bodyErrorType(error);
    if (type === BodyError.TooLarge) {
      refuse(response, DoorFailure.PayloadTooLarge, `The body is over ${bodyLimit}.`);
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
