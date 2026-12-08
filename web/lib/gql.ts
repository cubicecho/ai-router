import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { print } from 'graphql';
import { isRecord } from './is-record.ts';

/** Where the app's GraphQL is: its own origin. */
export const GRAPHQL_ENDPOINT = '/graphql';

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

/** A refusal or failure the server reported, with its code for the UI to branch on. */
export class RequestError extends Error {
  /** `extensions.code`, such as `BAD_USER_INPUT` or `NOT_FOUND`. Empty when there was none. */
  readonly code: string;
  /** The error's whole `extensions`. */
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
 * Sends one of the UI's operations to the app's `/graphql`, typed by its document.
 *
 * @typeParam TResult - What the operation answers.
 * @typeParam TVariables - What it takes.
 * @param document - The operation, from codegen (`@/__generated__/graphql`).
 * @param variables - Its variables; left out for an operation that takes none.
 * @param [signal] - Abandons the request.
 * @returns The answer's `data`.
 * @throws {@link RequestError} With the first error's message, code and extensions.
 */
export async function request<TResult, TVariables>(
  document: TypedDocumentNode<TResult, TVariables>,
  ...[variables, signal]: RequestArgs<TVariables>
): Promise<TResult> {
  const response = await fetch(GRAPHQL_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: print(document), variables }),
    signal,
  });
  const body: unknown = await response.json().catch(() => null);
  if (!isGraphQLResponse<TResult>(body)) {
    throw new RequestError(`The server answered HTTP ${response.status} with no GraphQL.`, '');
  }
  return dataOf(body, `The server answered with no data (HTTP ${response.status}).`);
}
