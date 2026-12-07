// The browser's one door to the upstreams: `POST /api/<upstream>/graphql` with `{ operationName, variables }`. The
// server looks the operation up in the catalogue, sends that document with the upstream's credential, and relays
// the answer. A subscription (agent-router's `runEvents`) is streamed through as server-sent events. Nothing from
// the browser's request reaches an upstream but the variables: no cookie, no header, no query text.
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { HttpStatus } from '@cubicecho/server-kit/http';
import type { Request, Response } from 'express';
import { OperationTypeNode } from 'graphql';
import type { Config } from './config.ts';
import { MS_PER_SECOND } from './consts.ts';
import { PROXY_DEFAULTS, type ProxySettings } from './defaults.ts';
import { ErrorCode, errorBody } from './errors.ts';
import type { OperationCatalogue } from './operations.ts';
import {
  credentialHeaders,
  isUpstreamId,
  UPSTREAM_GRAPHQL_PATH,
  UPSTREAMS,
  type UpstreamId,
  upstreamUrl,
} from './upstreams.ts';
import { ExtraHttpStatus, MediaType } from './vocabulary.ts';

/** What a query or mutation asks an upstream to answer with. */
const GRAPHQL_ACCEPT = `${MediaType.GraphqlResponse}, ${MediaType.Json}`;
/** What every JSON media type's name holds. */
const JSON_SUBTYPE = 'json';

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
    variables === undefined || variables === null || (typeof variables === 'object' && !Array.isArray(variables));
  return isVariables ? { operationName, variables: (variables ?? {}) as Record<string, unknown> } : null;
}

/**
 * Builds the door.
 *
 * @param deps - The configuration, the catalogue and how requests leave.
 * @returns The door.
 */
export function createProxy({ config, operations, fetch: send = fetch, settings }: ProxyDeps): UpstreamDoor {
  const { requestTimeoutSeconds } = { ...PROXY_DEFAULTS, ...settings };
  const requestTimeoutMs = requestTimeoutSeconds * MS_PER_SECOND;
  const openStreams = new Set<AbortController>();

  async function handle(req: Request, res: Response): Promise<void> {
    const upstreamId = String(req.params.upstream ?? '');
    if (!isUpstreamId(upstreamId)) {
      res.status(HttpStatus.NotFound).json(errorBody(`No upstream is called "${upstreamId}".`, ErrorCode.NotFound));
      return;
    }
    const definition = UPSTREAMS[upstreamId];
    const body = readBody(req.body);
    const operation = body === null ? undefined : operations[upstreamId].get(body.operationName);
    if (body === null || operation === undefined) {
      res
        .status(HttpStatus.BadRequest)
        .json(errorBody(`${definition.title} has no operation of the UI's by that name.`, ErrorCode.UnknownOperation));
      return;
    }
    const target = config.upstreams[upstreamId];
    if (target.baseUrl === null) {
      res
        .status(HttpStatus.ServiceUnavailable)
        .json(errorBody(`${definition.title} isn't set up here: set ${definition.urlEnv}.`, ErrorCode.UpstreamUnset));
      return;
    }
    const isStream = operation.type === OperationTypeNode.SUBSCRIPTION;
    const controller = new AbortController();
    const timeout = isStream ? null : setTimeout(() => controller.abort(), requestTimeoutMs);
    // The browser going away stops the upstream call too.
    res.on('close', () => controller.abort());
    let upstream: globalThis.Response;
    try {
      upstream = await send(upstreamUrl(target.baseUrl, UPSTREAM_GRAPHQL_PATH), {
        method: 'POST',
        headers: {
          'content-type': MediaType.Json,
          accept: isStream ? MediaType.EventStream : GRAPHQL_ACCEPT,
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
    if (isStream && contentType.startsWith(MediaType.EventStream) && upstream.body !== null) {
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
    if (!contentType.includes(JSON_SUBTYPE)) {
      res
        .status(ExtraHttpStatus.BadGateway)
        .json(
          errorBody(`${definition.title} answered HTTP ${upstream.status} with no GraphQL.`, ErrorCode.UpstreamFailed),
        );
      return;
    }
    res.status(upstream.status).type(MediaType.Json).send(text);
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
      .status(isTimeout ? ExtraHttpStatus.GatewayTimeout : ExtraHttpStatus.BadGateway)
      .json(
        errorBody(
          isTimeout ? `${title} didn't answer within ${requestTimeoutSeconds} s.` : `${title} can't be reached.`,
          ErrorCode.UpstreamFailed,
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
    res.set({ 'content-type': MediaType.EventStream, 'cache-control': 'no-cache', 'x-accel-buffering': 'no' });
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
