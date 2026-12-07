// The browser's one door to the upstreams: `POST /api/<upstream>/graphql` with `{ operationName, variables }`. The
// server looks the operation up in the catalogue, sends that document with the upstream's credential, and relays
// the answer. A subscription (agent-router's `runEvents`) is streamed through as server-sent events. Nothing from
// the browser's request reaches an upstream but the variables: no cookie, no header, no query text.
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { HttpStatus } from '@cubicecho/server-kit/http';
import type { Request, Response } from 'express';
import type { Config } from './config.ts';
import type { OperationCatalogue } from './operations.ts';
import {
  credentialHeaders,
  isUpstreamId,
  UPSTREAM_GRAPHQL_PATH,
  UPSTREAMS,
  type UpstreamId,
  upstreamUrl,
} from './upstreams.ts';

/** The statuses this door sends that the kit's `HttpStatus` doesn't name. */
const ProxyStatus = { BadGateway: 502, GatewayTimeout: 504 } as const;
/** Milliseconds in a second. */
const MS_PER_SECOND = 1000;

/** What a stream's `accept` names. */
export const EVENT_STREAM = 'text/event-stream';

/** The codes a refusal from this door carries in `extensions.code`, beside the upstreams' own. */
export const ProxyErrorCode = {
  /** No such upstream. */
  NotFound: 'NOT_FOUND',
  /** The operation isn't one of the UI's. */
  UnknownOperation: 'UNKNOWN_OPERATION',
  /** This deployment doesn't name the upstream's URL. */
  UpstreamUnset: 'UPSTREAM_UNSET',
  /** The upstream couldn't be reached, or answered with something other than GraphQL. */
  UpstreamFailed: 'UPSTREAM_FAILED',
  /** The request itself couldn't be read: not JSON, or too large. */
  BadRequest: 'BAD_REQUEST',
  /** This server failed; the error is in its log. */
  InternalServerError: 'INTERNAL_SERVER_ERROR',
} as const;

/** One of {@link ProxyErrorCode}'s values. */
export type ProxyErrorCode = (typeof ProxyErrorCode)[keyof typeof ProxyErrorCode];

/** Tunable limits of the door. */
export interface ProxySettings {
  /** How long a query or mutation may take upstream before it is abandoned, in ms. */
  requestTimeoutMs: number;
}

/** The door's defaults. */
export const PROXY_DEFAULTS: Readonly<ProxySettings> = Object.freeze({
  /** @defaultValue 60 s: a model listing or an install can be slow. */
  requestTimeoutMs: 60_000,
});

/** What the door is built from. */
export interface ProxyDeps {
  config: Pick<Config, 'upstreams'>;
  operations: OperationCatalogue;
  /** How requests leave; tests pass a fake. */
  fetch?: typeof fetch;
  settings?: Partial<ProxySettings>;
}

/** The door, and what shutdown needs from it. */
export interface UpstreamDoor {
  /** Answers `POST /api/:upstream/graphql`. */
  handle(req: Request, res: Response): Promise<void>;
  /** Ends every open stream: run at the drain deadline. */
  closeStreams(): void;
}

/** An upstream call that failed, as the door logs and answers it. */
interface FailedCall {
  upstreamId: UpstreamId;
  operationName: string;
  /** Aborted when the time limit passed or the browser left. */
  controller: AbortController;
  /** What the call threw. */
  error: unknown;
}

/**
 * A GraphQL answer carrying one error.
 *
 * @param message - What went wrong.
 * @param code - Its code.
 * @returns The body.
 */
export function errorBody(
  message: string,
  code: ProxyErrorCode,
): { errors: { message: string; extensions: { code: string } }[] } {
  return { errors: [{ message, extensions: { code } }] };
}

/**
 * Reads the request's body as far as this door uses it.
 *
 * @param body - Express's parsed JSON.
 * @returns The operation's name and its variables, or null when the body isn't that shape.
 */
function readBody(body: unknown): { operationName: string; variables: Record<string, unknown> } | null {
  if (typeof body !== 'object' || body === null) {
    return null;
  }
  const { operationName, variables } = body as { operationName?: unknown; variables?: unknown };
  if (typeof operationName !== 'string') {
    return null;
  }
  const isVariables =
    variables === undefined ||
    variables === null ||
    (typeof variables === 'object' && Array.isArray(variables) === false);
  return isVariables ? { operationName, variables: (variables ?? {}) as Record<string, unknown> } : null;
}

/**
 * Builds the door.
 *
 * @param deps - The configuration, the catalogue and how requests leave.
 * @returns The door.
 */
export function createProxy({ config, operations, fetch: send = fetch, settings }: ProxyDeps): UpstreamDoor {
  const { requestTimeoutMs } = { ...PROXY_DEFAULTS, ...settings };
  const openStreams = new Set<AbortController>();

  async function handle(req: Request, res: Response): Promise<void> {
    const upstreamId = String(req.params.upstream ?? '');
    if (isUpstreamId(upstreamId) === false) {
      res
        .status(HttpStatus.NotFound)
        .json(errorBody(`No upstream is called "${upstreamId}".`, ProxyErrorCode.NotFound));
      return;
    }
    const definition = UPSTREAMS[upstreamId];
    const body = readBody(req.body);
    const operation = body === null ? undefined : operations[upstreamId].get(body.operationName);
    if (body === null || operation === undefined) {
      res
        .status(HttpStatus.BadRequest)
        .json(
          errorBody(`${definition.title} has no operation of the UI's by that name.`, ProxyErrorCode.UnknownOperation),
        );
      return;
    }
    const target = config.upstreams[upstreamId];
    if (target.baseUrl === null) {
      res
        .status(HttpStatus.ServiceUnavailable)
        .json(
          errorBody(`${definition.title} isn't set up here: set ${definition.urlEnv}.`, ProxyErrorCode.UpstreamUnset),
        );
      return;
    }
    const isStream = operation.type === 'subscription';
    const controller = new AbortController();
    const timeout = isStream ? null : setTimeout(() => controller.abort(), requestTimeoutMs);
    // The browser going away stops the upstream call too.
    res.on('close', () => controller.abort());
    let upstream: globalThis.Response;
    try {
      upstream = await send(upstreamUrl(target.baseUrl, UPSTREAM_GRAPHQL_PATH), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: isStream ? EVENT_STREAM : 'application/graphql-response+json, application/json',
          ...credentialHeaders(definition, target.credential),
        },
        body: JSON.stringify({ query: operation.document, variables: body.variables, operationName: operation.name }),
        signal: controller.signal,
      });
    } catch (error) {
      if (timeout !== null) {
        clearTimeout(timeout);
      }
      refuseFailedCall(res, { upstreamId, operationName: operation.name, controller, error });
      return;
    }
    const contentType = upstream.headers.get('content-type') ?? '';
    if (isStream && contentType.startsWith(EVENT_STREAM) && upstream.body !== null) {
      await relayStream(upstream.body, res, controller);
      return;
    }
    const { text, error } = await upstream.text().then(
      (read) => ({ text: read, error: null }),
      (failure: unknown) => ({ text: null, error: failure }),
    );
    if (timeout !== null) {
      clearTimeout(timeout);
    }
    if (text === null) {
      refuseFailedCall(res, { upstreamId, operationName: operation.name, controller, error });
      return;
    }
    if (contentType.includes('json') === false) {
      res
        .status(ProxyStatus.BadGateway)
        .json(
          errorBody(
            `${definition.title} answered HTTP ${upstream.status} with no GraphQL.`,
            ProxyErrorCode.UpstreamFailed,
          ),
        );
      return;
    }
    res.status(upstream.status).type('application/json').send(text);
  }

  /**
   * Logs an upstream call that failed, and answers the browser in the door's format if it is still there.
   *
   * @param res - The browser's response.
   * @param failure - The call that failed.
   * @param failure.upstreamId - The upstream it went to.
   * @param failure.operationName - The operation it sent.
   * @param failure.controller - Its abort controller: aborted means the time limit, or the browser leaving.
   * @param failure.error - What the call threw.
   *
   * @remarks
   * The browser gets a fixed message: an error from the call can hold the upstream's address.
   */
  function refuseFailedCall(res: Response, { upstreamId, operationName, controller, error }: FailedCall): void {
    const browserLeft = res.headersSent || res.destroyed;
    if (browserLeft) {
      return;
    }
    const isTimeout = controller.signal.aborted;
    const { title } = UPSTREAMS[upstreamId];
    console.error(`[proxy] ${upstreamId} ${operationName} failed${isTimeout ? ' (time limit)' : ''}:`, error);
    res
      .status(isTimeout ? ProxyStatus.GatewayTimeout : ProxyStatus.BadGateway)
      .json(
        errorBody(
          isTimeout
            ? `${title} didn't answer within ${requestTimeoutMs / MS_PER_SECOND} s.`
            : `${title} can't be reached.`,
          ProxyErrorCode.UpstreamFailed,
        ),
      );
  }

  async function relayStream(
    body: ReadableStream<Uint8Array>,
    res: Response,
    controller: AbortController,
  ): Promise<void> {
    openStreams.add(controller);
    res.status(HttpStatus.Ok);
    res.set({ 'content-type': EVENT_STREAM, 'cache-control': 'no-cache', 'x-accel-buffering': 'no' });
    res.flushHeaders();
    try {
      await pipeline(Readable.fromWeb(body as import('node:stream/web').ReadableStream), res, {
        signal: controller.signal,
      });
    } catch {
      // Either side closing ends the stream; there is nobody left to tell.
    } finally {
      openStreams.delete(controller);
      res.end();
    }
  }

  return {
    handle,
    closeStreams() {
      for (const controller of openStreams) {
        controller.abort();
      }
    },
  };
}
