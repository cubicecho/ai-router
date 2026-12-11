import { errorMessage } from '@cubicecho/server-kit/graphql';
import express, { type Response as ExpressResponse, type NextFunction, type Request, Router } from 'express';
import type { DB } from '../db/client.ts';
import { MODELS_DOOR_DEFAULTS, type ModelsDoorSettings } from '../defaults.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { DoorFailure, refuse } from './failures.ts';
import { forwardToProvider } from './forward.ts';
import { findListedModel, findProviderModel, listProviderModels } from './provider-models.ts';

// The app's /v1: OpenAI's API, for apps. Every model is `<provider>/<model>`, and any JSON POST that names one (chat
// completions, embeddings, responses) goes straight to its provider, at the same path under its base URL.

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

/** A call's body: a JSON object that names a model. */
type ModelBody = Record<string, unknown> & { model: string };

/** Path segments that would climb out of the provider's base path. */
const DOT_SEGMENTS = new Set(['.', '..']);

/** Any origin, for reading the query off a request's URL; nothing is fetched from it. */
const URL_BASE = 'http://door.invalid';

/**
 * Tells whether a parsed body names a model.
 *
 * @param body - The parsed request body.
 * @returns True for a JSON object whose `model` is a string that is not empty.
 */
function isModelBody(body: unknown): body is ModelBody {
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
 * The provider path a call goes to: the caller's path under `/v1`, each segment encoded again, and its query.
 *
 * @param segments - The path's segments after `/v1`, decoded.
 * @param originalUrl - The caller's URL, for its query.
 * @returns The path under the provider's base URL; undefined when a segment is `.` or `..`.
 */
function providerPath(segments: readonly string[], originalUrl: string): string | undefined {
  const climbs = segments.some((segment) => DOT_SEGMENTS.has(segment));
  if (climbs) {
    return undefined;
  }
  const { search } = new URL(originalUrl, URL_BASE);
  return `${segments.map(encodeURIComponent).join('/')}${search}`;
}

/**
 * Builds the app's `/v1`, mounted at {@link MODELS_PATH}.
 *
 * @param deps - The database, and the box that opens providers' keys.
 * @param overrides - The door's settings, for a test.
 * @returns The router: `GET /models`, `GET /models/<id>` and every JSON `POST` that names a model, with OpenAI's
 *   error envelope on every refusal.
 */
export function createModelsDoor({ db, box }: ModelsDoorDeps, overrides: Partial<ModelsDoorSettings> = {}): Router {
  const { bodyLimit, listTimeoutSeconds } = { ...MODELS_DOOR_DEFAULTS, ...overrides };
  const router = Router();

  router.get('/models', async (_request, response) => {
    const models = await listProviderModels(db, box, listTimeoutSeconds);
    const data = models.map(({ id, ownedBy }) => modelObject(id, ownedBy));
    response.json({ object: 'list', data });
  });

  router.get('/models/*id', async (request, response) => {
    const id = request.params.id.join('/');
    const model = await findListedModel(db, box, id, listTimeoutSeconds);
    if (model === undefined) {
      const said = `The model "${id}" is not listed. The models are on GET /v1/models.`;
      refuse(response, DoorFailure.ModelNotFound, said);
      return;
    }
    response.json(modelObject(model.id, model.ownedBy));
  });

  router.post('/*path', express.json({ limit: bodyLimit }), async (request, response) => {
    const path = providerPath(request.params.path, request.originalUrl);
    if (path === undefined) {
      refuse(response, DoorFailure.BadRequest, `${request.originalUrl} is not a path /v1 forwards.`);
      return;
    }
    const body: unknown = request.body;
    if (!isModelBody(body)) {
      const said = 'The body must be a JSON object with a "model" string: <provider>/<model>.';
      refuse(response, DoorFailure.BadRequest, said, 'model');
      return;
    }
    const providerModel = await findProviderModel(db, body.model);
    if (providerModel === undefined) {
      const said = `The model "${body.model}" is no <provider>/<model> of a provider that is on. The models are on GET /v1/models.`;
      refuse(response, DoorFailure.ModelNotFound, said, 'model');
      return;
    }
    const callerGone = callerGoneSignal(response);
    const accept = request.get('accept');
    await forwardToProvider({ ...providerModel, path, body, accept, box, callerGone }, response);
  });

  router.use((request: Request, response: ExpressResponse) => {
    const said = `${request.method} ${request.originalUrl} is not served. /v1 serves GET /models, GET /models/<id> and a JSON POST to any provider path.`;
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
