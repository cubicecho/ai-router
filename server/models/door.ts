import { errorMessage } from '@cubicecho/server-kit/graphql';
import express, { type Response as ExpressResponse, type NextFunction, type Request, Router } from 'express';
import type { DB } from '../db/client.ts';
import { MODELS_DOOR_DEFAULTS, type ModelsDoorSettings, USAGE_DEFAULTS } from '../defaults.ts';
import { affinityKey, SESSION_HEADER } from '../pools/affinity.ts';
import { outcomeOf, type PoolBalancer } from '../pools/balancer.ts';
import { findPoolRoute, isPoolName, listPoolNames, type PoolRoute } from '../pools/pool-route.ts';
import { propsUrl } from '../providers/ask-models.ts';
import type { ModelLists } from '../providers/model-lists.ts';
import { providerHeaders } from '../providers/reach.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import type { UsageLog } from '../usage/log.ts';
import { DoorFailure, refuse } from './failures.ts';
import { forwardToProvider, relayFromProvider } from './forward.ts';
import {
  findListedModel,
  findProviderModel,
  type ListedModel,
  listProviderModels,
  type ProviderModel,
} from './provider-models.ts';
import { createStreamUsageRefusals } from './stream-usage.ts';

// The app's /v1: OpenAI's API, for apps. Every model is `<provider>/<model>`, and any JSON POST that names one (chat
// completions, embeddings, responses) goes straight to its provider, at the same path under its base URL. llama.cpp's
// `/props` is answered too, by the provider the model names. Every answered call is counted (`usage/`); under
// `/v1/w/<workspace>` the same door counts its calls to that workspace, which is the `modelsUrl` a run is handed.
// A pool's name is a model too: a call that names one goes to one of its targets (`pools/`).

/** Where the models door is mounted. */
export const MODELS_PATH = '/v1';

/** Where under {@link MODELS_PATH} the door is served again for one workspace, whose calls it counts to it. */
export const WORKSPACE_MODELS_PATH = '/w/:workspace';

/** What the models door talks to. */
export interface ModelsDoorDeps {
  db: DB;
  /** Opens providers' keys. */
  box: SecretBox;
  /** Each provider's model list, kept for a while. */
  modelLists: ModelLists;
  /** Where answered calls are counted. */
  usage: UsageLog;
  /** Picks a pool's target for each call that names a pool, and counts what each target has in flight. */
  pools: PoolBalancer;
}

/** What `/v1/models` says owns a pool. */
const POOL_OWNER = 'pool';

/** body-parser's error types for a body over the limit, and one that is not JSON. */
const BodyError = { TooLarge: 'entity.too.large', NotJson: 'entity.parse.failed' } as const;

/** A call's body: a JSON object that names a model. */
type ModelBody = Record<string, unknown> & { model: string };

/** Where on `response.locals` the door keeps the slug of the workspace a call came through. */
const WORKSPACE_LOCAL = 'workspaceSlug';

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
 * @param model - The model as listed.
 * @returns The object, with `context_length` when the provider said the window it serves the model in.
 */
function modelObject({ id, ownedBy, contextLength }: ListedModel): Record<string, unknown> {
  const object = { id, object: 'model', created: 0, owned_by: ownedBy };
  return contextLength === null ? object : { ...object, context_length: contextLength };
}

/**
 * A pool as `/v1/models` lists it.
 *
 * @param name - The pool's name.
 * @returns The model.
 */
function poolModel(name: string): ListedModel {
  return { id: name, ownedBy: POOL_OWNER, contextLength: null };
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
 * The workspace a call came through.
 *
 * @param response - The caller's response, whose locals the workspace's mount set.
 * @returns The workspace's slug; null for a call on `/v1` itself.
 */
function workspaceOf(response: ExpressResponse): string | null {
  const slug: unknown = response.locals[WORKSPACE_LOCAL];
  return typeof slug === 'string' ? slug : null;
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
 * Sends a call that names a pool to one of its targets, holding the target's slot until the answer ends.
 *
 * @param balancer - Picks the target and holds its slot.
 * @param poolRoute - The pool and its targets whose provider is on.
 * @param key - The call's affinity key, if it has one.
 * @param forward - Sends the call to a target.
 * @param response - The caller's response, not started.
 *
 * @remarks
 * The target's outcome is read off the status the caller was answered with. A call is never sent to a second target:
 * a target that fails is the caller's failure, as a provider's is.
 */
async function forwardToPool(
  balancer: PoolBalancer,
  { pool, candidates }: PoolRoute,
  key: string | undefined,
  forward: (target: ProviderModel) => Promise<void>,
  response: ExpressResponse,
): Promise<void> {
  if (candidates.length === 0) {
    const said = `The pool "${pool.name}" has no target whose provider is on.`;
    refuse(response, DoorFailure.NoTarget, said, 'model');
    return;
  }
  const lease = balancer.acquire(pool, candidates, key);
  try {
    await forward(lease);
  } finally {
    // A caller that left before any answer leaves nothing to tell the target by.
    lease.finish(response.headersSent ? outcomeOf(response.statusCode) : null);
  }
}

/**
 * Builds the app's `/v1`, mounted at {@link MODELS_PATH}, and again under {@link WORKSPACE_MODELS_PATH}.
 *
 * @param deps - The database, the box that opens providers' keys, the model lists, the usage log and the pools'
 *   balancer.
 * @param overrides - The door's settings, for a test.
 * @returns The router: `GET /models`, `GET /models/<id>`, `GET /props` and every JSON `POST` that names a model, with OpenAI's
 *   error envelope on every refusal.
 */
export function createModelsDoor(
  { db, box, modelLists, usage, pools }: ModelsDoorDeps,
  overrides: Partial<ModelsDoorSettings> = {},
): Router {
  const { bodyLimit, propsTimeoutSeconds } = { ...MODELS_DOOR_DEFAULTS, ...overrides };
  const refusals = createStreamUsageRefusals();
  const router = Router();

  router.get('/models', async (_request, response) => {
    const [models, poolNames] = await Promise.all([listProviderModels(db, modelLists), listPoolNames(db)]);
    response.json({ object: 'list', data: [...models, ...poolNames.map(poolModel)].map(modelObject) });
  });

  router.get('/models/*id', async (request, response) => {
    const id = request.params.id.join('/');
    const isPool = await isPoolName(db, id);
    const model = isPool ? poolModel(id) : await findListedModel(db, modelLists, id);
    if (model === undefined) {
      const said = `The model "${id}" is not listed. The models are on GET /v1/models.`;
      refuse(response, DoorFailure.ModelNotFound, said);
      return;
    }
    response.json(modelObject(model));
  });

  router.get('/props', async (request, response) => {
    const { model } = request.query;
    const namesModel = typeof model === 'string' && model !== '';
    if (!namesModel) {
      refuse(response, DoorFailure.BadRequest, 'GET /v1/props takes ?model=<provider>/<model>.', 'model');
      return;
    }
    const providerModel = await findProviderModel(db, model);
    if (providerModel === undefined) {
      const said = `The model "${model}" is no <provider>/<model> of a provider that is on. The models are on GET /v1/models.`;
      refuse(response, DoorFailure.ModelNotFound, said, 'model');
      return;
    }
    const { provider } = providerModel;
    const sent = {
      provider,
      url: propsUrl(provider, providerModel.model),
      request: { method: 'GET', headers: providerHeaders(provider, box) },
      timeoutSeconds: propsTimeoutSeconds,
      callerGone: callerGoneSignal(response),
    };
    await relayFromProvider(sent, response);
  });

  router.post('/*path', express.json({ limit: bodyLimit }), async (request, response) => {
    const path = providerPath(request.params.path, request.originalUrl);
    if (path === undefined) {
      refuse(response, DoorFailure.BadRequest, `${request.originalUrl} is not a path /v1 forwards.`);
      return;
    }
    const body: unknown = request.body;
    if (!isModelBody(body)) {
      const said = 'The body must be a JSON object with a "model" string: <provider>/<model>, or a pool.';
      refuse(response, DoorFailure.BadRequest, said, 'model');
      return;
    }
    const providerModel = await findProviderModel(db, body.model);
    const poolRoute = providerModel === undefined ? await findPoolRoute(db, body.model) : undefined;
    const callerGone = callerGoneSignal(response);
    const { maxReadBodyBytes } = USAGE_DEFAULTS;
    const counting = { usage, refusals, workspaceSlug: workspaceOf(response), maxReadBodyBytes };
    const forward = (target: ProviderModel): Promise<void> => {
      const accept = request.get('accept');
      const route = request.params.path.join('/');
      return forwardToProvider({ ...target, path, route, body, accept, box, callerGone, counting }, response);
    };
    if (providerModel !== undefined) {
      await forward(providerModel);
      return;
    }
    if (poolRoute === undefined) {
      const said = `The model "${body.model}" is no <provider>/<model> of a provider that is on, nor a pool that is on. The models are on GET /v1/models.`;
      refuse(response, DoorFailure.ModelNotFound, said, 'model');
      return;
    }
    await forwardToPool(pools, poolRoute, affinityKey(body, request.get(SESSION_HEADER)), forward, response);
  });

  router.use((request: Request, response: ExpressResponse) => {
    const said = `${request.method} ${request.originalUrl} is not served. /v1 serves GET /models, GET /models/<id>, GET /props?model=<id> and a JSON POST to any provider path.`;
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

  const door = Router();
  door.use(
    WORKSPACE_MODELS_PATH,
    (request: Request<{ workspace: string }>, response: ExpressResponse, next: NextFunction) => {
      response.locals[WORKSPACE_LOCAL] = request.params.workspace;
      next();
    },
    router,
  );
  door.use(router);
  return door;
}
