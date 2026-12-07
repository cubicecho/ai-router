import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { type DocumentNode, Kind } from 'graphql';
import { isRecord } from './is-record.ts';
import { type UpstreamId, upstreamEndpoint } from './upstreams.ts';

/** The code a missing or expired session is refused with. */
export const UNAUTHENTICATED = 'UNAUTHENTICATED';

/** One error in a GraphQL answer, as far as the UI reads it. */
interface GraphQLErrorBody {
  message: string;
  extensions?: { code?: string; [key: string]: unknown };
}

/** A GraphQL answer. */
export interface GraphQLResponse<T> {
  data?: T | null;
  errors?: GraphQLErrorBody[];
}

/**
 * Whether a parsed body has a GraphQL answer's shape. Its `data` is the operation's to type.
 *
 * @typeParam TResult - What the operation answers.
 * @param value - The parsed body.
 * @returns true for an object whose `errors`, when present, is a list.
 */
function isGraphQLResponse<TResult>(value: unknown): value is GraphQLResponse<TResult> {
  return isRecord(value) && (value.errors === undefined || Array.isArray(value.errors));
}

/** A refusal or failure the server or an upstream reported, with its code for the UI to branch on. */
export class RequestError extends Error {
  /** `extensions.code`, such as `UNAUTHENTICATED`, `UPSTREAM_UNSET` or `BAD_USER_INPUT`. Empty when there was none. */
  readonly code: string;
  /** The error's whole `extensions`, holding such things as a refused save's `errors` and `warnings`. */
  readonly extensions: Readonly<Record<string, unknown>>;

  /**
   * Builds the error from the answer's first error.
   *
   * @param message - What the server said.
   * @param code - Its code.
   * @param extensions - The error's `extensions`, as the server sent them.
   */
  constructor(message: string, code: string, extensions: Readonly<Record<string, unknown>> = {}) {
    super(message);
    this.name = 'RequestError';
    this.code = code;
    this.extensions = extensions;
  }
}

/**
 * The name of a document's operation, which is all the server needs: it holds the documents itself.
 *
 * @param document - A document from codegen.
 * @returns Its operation's name.
 * @throws {Error} For a document with no named operation, which codegen never makes.
 */
export function operationNameOf(document: DocumentNode): string {
  for (const definition of document.definitions) {
    if (definition.kind === Kind.OPERATION_DEFINITION && definition.name !== undefined) {
      return definition.name.value;
    }
  }
  throw new Error('A document with no named operation reached the client.');
}

/**
 * Reads an answer, throwing its first error.
 *
 * @typeParam TResult - What the operation answers.
 * @param body - The answer.
 * @param noDataMessage - What to throw when it has neither data nor errors.
 * @returns Its `data`.
 * @throws {@link RequestError} With the first error's message, code and extensions.
 */
export function dataOf<TResult>(body: GraphQLResponse<TResult>, noDataMessage: string): TResult {
  const [first] = body.errors ?? [];
  if (first !== undefined) {
    throw new RequestError(first.message, first.extensions?.code ?? '', first.extensions ?? {});
  }
  if (body.data === undefined || body.data === null) {
    throw new RequestError(noDataMessage, '');
  }
  return body.data;
}

/** What `request` takes after its document: the variables, left out for an operation that takes none, then a signal. */
type RequestArgs<TVariables> =
  TVariables extends Record<string, never>
    ? [variables?: undefined, signal?: AbortSignal]
    : [variables: TVariables, signal?: AbortSignal];

/**
 * Sends one of the UI's operations to an upstream, through the server, typed by its document.
 *
 * @typeParam TResult - What the operation answers.
 * @typeParam TVariables - What it takes.
 * @param upstream - Which upstream the document was written for: its file is under `web/graphql/<upstream>/`.
 * @param document - The operation, from codegen.
 * @param variables - Its variables; left out for an operation that takes none.
 * @param [signal] - Abandons the request.
 * @returns The answer's `data`.
 * @throws {@link RequestError} With the first error's message, code and extensions.
 */
export async function request<TResult, TVariables>(
  upstream: UpstreamId,
  document: TypedDocumentNode<TResult, TVariables>,
  ...[variables, signal]: RequestArgs<TVariables>
): Promise<TResult> {
  const response = await fetch(upstreamEndpoint(upstream), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ operationName: operationNameOf(document), variables }),
    signal,
  });
  const body: unknown = await response.json().catch(() => null);
  if (!isGraphQLResponse<TResult>(body)) {
    throw new RequestError(`The server answered HTTP ${response.status} with no GraphQL.`, '');
  }
  return dataOf(body, `The server answered with no data (HTTP ${response.status}).`);
}

/**
 * Whether a failure means the session is gone.
 *
 * @param error - What a request threw.
 * @returns true for UNAUTHENTICATED.
 */
export function isSignedOut(error: unknown): boolean {
  return error instanceof RequestError && error.code === UNAUTHENTICATED;
}
