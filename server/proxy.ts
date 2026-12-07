// The browser's one door to the upstreams: `POST /api/<upstream>/graphql` with `{ operationName, variables }`. The
// server looks the operation up in the catalogue, sends that document with the upstream's credential, and relays
// the answer. A subscription (agent-router's `runEvents`) is streamed through as server-sent events. Nothing from
// the browser's request reaches an upstream but the variables: no cookie, no header, no query text.
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { HttpStatus } from '@cubicecho/server-kit/http';
import type { Request, Response } from 'express';
import { OperationTypeNode } from 'graphql';
import type { Config } from './config.ts';
import { MS_PER_SECOND } from './consts.ts';
import { PROXY_DEFAULTS, type ProxySettings } from './defaults.ts';
import { ErrorCode, errorBody } from './errors.ts';
import type { KnownOperation, OperationCatalogue } from './operations.ts';
import {
  credentialHeaders,
  isUpstreamId,
  UPSTREAM_GRAPHQL_PATH,
  UPSTREAMS,
  type UpstreamDefinition,
  type UpstreamId,
  upstreamUrl,
} from './upstreams.ts';
import { ExtraHttpStatus, HttpMethod, MediaType } from './vocabulary.ts';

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

/** A request the door has checked, and will send upstream. */
interface CheckedCall {
  upstreamId: UpstreamId;
  definition: UpstreamDefinition;
  operation: KnownOperation;
  /** The browser's variables: the only thing from its request that goes on. */
  variables: Record<string, unknown>;
  /** Where the upstream runs. */
  baseUrl: URL;
  /** Its credential, or null for none. */
  credential: string | null;
  /** Whether the operation is a subscription, streamed through as server-sent events. */
  isStream: boolean;
}

/** A request the door answers itself, in GraphQL's error format. */
class Refusal {
  /** The HTTP status. */
  readonly status: number;
  /** What went wrong, for the browser. */
  readonly message: string;
  /** Its code, in `extensions.code`. */
  readonly code: ErrorCode;

  /**
   * Holds one refusal.
   *
   * @param status - The HTTP status.
   * @param message - What went wrong, for the browser.
   * @param code - Its code.
   */
  constructor(status: number, message: string, code: ErrorCode) {
    this.status = status;
    this.message = message;
    this.code = code;
  }
}

/** An upstream call that failed, as the door logs and answers it. */
interface FailedCall {
  call: CheckedCall;
  /** Aborted when the time limit passed or the browser left. */
  controller: AbortController;
  /** What the call threw. */
  error: unknown;
}

/** The body the door reads: an operation's name and its variables. */
interface DoorBody {
  operationName: string;
  variables: Record<string, unknown>;
}

/**
 * Whether a value is a JSON object.
 *
 * @param value - Parsed JSON.
 * @returns True for an object that is neither null nor an array.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads the request's body as far as this door uses it.
 *
 * @param body - Express's parsed JSON.
 * @returns The operation's name and its variables, or null when the body isn't that shape.
 */
function readBody(body: unknown): DoorBody | null {
  if (!isRecord(body)) {
    return null;
  }
  const { operationName, variables } = body;
  if (typeof operationName !== 'string') {
    return null;
  }
  const hasNoVariables = variables === undefined || variables === null;
  if (hasNoVariables) {
    return { operationName, variables: {} };
  }
  return isRecord(variables) ? { operationName, variables } : null;
}

/**
 * Answers a refusal.
 *
 * @param res - The browser's response.
 * @param refusal - Its status, message and code.
 */
function refuse(res: Response, { status, message, code }: Refusal): void {
  res.status(status).json(errorBody(message, code));
}

/**
 * Hands fetch's body to Node's stream functions.
 *
 * @param body - An upstream's body, as fetch gives it.
 * @returns The same stream, typed as Node's stream functions take it.
 */
function toNodeStream(body: ReadableStream<Uint8Array>): NodeReadableStream<Uint8Array> {
  // Node's fetch hands back Node's own web stream: only the DOM and Node typings of ReadableStream differ.
  return body as NodeReadableStream<Uint8Array>;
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

  /**
   * Answers one request at the door: checks it, sends it upstream and relays the answer.
   *
   * @param req - The browser's request.
   * @param res - The browser's response.
   */
  async function handle(req: Request, res: Response): Promise<void> {
    const checked = checkCall(req);
    if (checked instanceof Refusal) {
      refuse(res, checked);
      return;
    }
    const controller = new AbortController();
    const timeout = checked.isStream ? null : setTimeout(() => controller.abort(), requestTimeoutMs);
    // The browser going away stops the upstream call too.
    res.on('close', () => controller.abort());
    try {
      await forward(checked, res, controller);
    } finally {
      if (timeout !== null) {
        clearTimeout(timeout);
      }
    }
  }

  /**
   * Checks a request against the catalogue and this deployment.
   *
   * @param req - The browser's request.
   * @returns The call to send, or why it is refused.
   */
  function checkCall(req: Request): CheckedCall | Refusal {
    const upstreamId = String(req.params.upstream ?? '');
    if (!isUpstreamId(upstreamId)) {
      return new Refusal(HttpStatus.NotFound, `No upstream is called "${upstreamId}".`, ErrorCode.NotFound);
    }
    const definition = UPSTREAMS[upstreamId];
    const body = readBody(req.body);
    const operation = body === null ? undefined : operations[upstreamId].get(body.operationName);
    const isUnknown = body === null || operation === undefined;
    if (isUnknown) {
      const message = `${definition.title} has no operation of the UI's by that name.`;
      return new Refusal(HttpStatus.BadRequest, message, ErrorCode.UnknownOperation);
    }
    const { baseUrl, credential } = config.upstreams[upstreamId];
    if (baseUrl === null) {
      const message = `${definition.title} isn't set up here: set ${definition.urlEnv}.`;
      return new Refusal(HttpStatus.ServiceUnavailable, message, ErrorCode.UpstreamUnset);
    }
    const isStream = operation.type === OperationTypeNode.SUBSCRIPTION;
    return { upstreamId, definition, operation, variables: body.variables, baseUrl, credential, isStream };
  }

  /**
   * Sends a checked call upstream and relays what comes back.
   *
   * @param call - The call.
   * @param res - The browser's response.
   * @param controller - Aborts the call: the time limit, the browser leaving, or shutdown.
   */
  async function forward(call: CheckedCall, res: Response, controller: AbortController): Promise<void> {
    const { answer, error } = await sendCall(call, controller.signal).then(
      (sent) => ({ answer: sent, error: null }),
      (failure: unknown) => ({ answer: null, error: failure }),
    );
    if (answer === null) {
      refuseFailedCall(res, { call, controller, error });
      return;
    }
    await relayAnswer(call, answer, res, controller);
  }

  /**
   * Posts a call's document and variables to its upstream, with the upstream's credential.
   *
   * @param call - The call.
   * @param signal - Abandons the request.
   * @returns The upstream's answer.
   */
  function sendCall(call: CheckedCall, signal: AbortSignal): Promise<globalThis.Response> {
    const { definition, operation, variables, baseUrl, credential, isStream } = call;
    return send(upstreamUrl(baseUrl, UPSTREAM_GRAPHQL_PATH), {
      method: HttpMethod.Post,
      headers: {
        'content-type': MediaType.Json,
        accept: isStream ? MediaType.EventStream : GRAPHQL_ACCEPT,
        ...credentialHeaders(definition, credential),
      },
      body: JSON.stringify({ query: operation.document, variables, operationName: operation.name }),
      signal,
    });
  }

  /**
   * Relays an upstream's answer: events as a stream, GraphQL as it came, anything else as a failure.
   *
   * @param call - The call it answers.
   * @param upstream - The upstream's answer.
   * @param res - The browser's response.
   * @param controller - Aborts reading the answer.
   */
  async function relayAnswer(
    call: CheckedCall,
    upstream: globalThis.Response,
    res: Response,
    controller: AbortController,
  ): Promise<void> {
    const contentType = upstream.headers.get('content-type') ?? '';
    const stream = upstream.body;
    const isEventStream = call.isStream && contentType.startsWith(MediaType.EventStream) && stream !== null;
    if (isEventStream) {
      await relayStream(stream, res, controller);
      return;
    }
    const { text, error } = await upstream.text().then(
      (read) => ({ text: read, error: null }),
      (failure: unknown) => ({ text: null, error: failure }),
    );
    if (text === null) {
      refuseFailedCall(res, { call, controller, error });
      return;
    }
    const isGraphql = contentType.includes(JSON_SUBTYPE);
    if (!isGraphql) {
      const message = `${call.definition.title} answered HTTP ${upstream.status} with no GraphQL.`;
      refuse(res, new Refusal(ExtraHttpStatus.BadGateway, message, ErrorCode.UpstreamFailed));
      return;
    }
    res.status(upstream.status).type(MediaType.Json).send(text);
  }

  /**
   * Logs an upstream call that failed, and answers the browser in the door's format if it is still there.
   *
   * @param res - The browser's response.
   * @param failure - The call that failed.
   * @param failure.call - The call.
   * @param failure.controller - Its abort controller: aborted means the time limit, or the browser leaving.
   * @param failure.error - What the call threw.
   *
   * @remarks
   * The browser gets a fixed message: an error from the call can hold the upstream's address.
   */
  function refuseFailedCall(res: Response, { call, controller, error }: FailedCall): void {
    const browserLeft = res.headersSent || res.destroyed;
    if (browserLeft) {
      return;
    }
    const isTimeout = controller.signal.aborted;
    const { upstreamId, operation, definition } = call;
    console.error(`[proxy] ${upstreamId} ${operation.name} failed${isTimeout ? ' (time limit)' : ''}:`, error);
    const refusal = isTimeout
      ? new Refusal(
          ExtraHttpStatus.GatewayTimeout,
          `${definition.title} didn't answer within ${requestTimeoutSeconds} s.`,
          ErrorCode.UpstreamFailed,
        )
      : new Refusal(ExtraHttpStatus.BadGateway, `${definition.title} can't be reached.`, ErrorCode.UpstreamFailed);
    refuse(res, refusal);
  }

  /**
   * Streams a subscription's server-sent events through to the browser, until either side closes.
   *
   * @param body - The upstream's event stream.
   * @param res - The browser's response.
   * @param controller - Ends the stream: the browser leaving, or shutdown.
   */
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
      await pipeline(Readable.fromWeb(toNodeStream(body)), res, { signal: controller.signal });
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
