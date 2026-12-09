import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { print } from 'graphql';
import { dataOf, GRAPHQL_ENDPOINT, type GraphQLResponse, RequestError } from './gql.ts';
import { readFrames } from './sse.ts';

// GraphQL subscriptions over server-sent events, as graphql-yoga serves them on `/graphql` in its "distinct
// connections" mode: one POST per subscription with `accept: text/event-stream`, a `next` event per result and a
// `complete` event at the end.

/** What Yoga names a frame that carries a result. */
const NEXT_EVENT = 'next';
/** What Yoga names the frame that ends the subscription. */
const COMPLETE_EVENT = 'complete';
/** A frame with no `event` field, which a server may send results as. */
const MESSAGE_EVENT = 'message';

/** Who hears a subscription. */
export interface SubscriptionHandlers<TResult> {
  /** Hears each result, in order. */
  onNext: (data: TResult) => void;
  /** Hears why it stopped early. Nothing is heard after it. */
  onError: (error: unknown) => void;
  /** Hears that the server ended it. Nothing is heard after it. */
  onComplete: () => void;
  /** Hears that the stream is open, so whatever was missed before it can be read again. */
  onOpen?: () => void;
}

/** The part of `fetch` a subscription uses, so a test can hand it a stream of its own. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Reads a result frame, throwing the first error it carries.
 *
 * @typeParam TResult - What the subscription yields.
 * @param data - The frame's data.
 * @returns The result's `data`.
 * @throws {@link RequestError} With the first error's message and code.
 */
function resultOf<TResult>(data: string): TResult {
  const body: GraphQLResponse<TResult> = JSON.parse(data);
  return dataOf(body, 'The server sent a result with no data.');
}

/**
 * Follows one subscription on the app's `/graphql`.
 *
 * @typeParam TResult - What each result holds.
 * @typeParam TVariables - What the subscription takes.
 * @param document - The subscription, from codegen.
 * @param variables - Its variables.
 * @param handlers - Who hears its results and its end.
 * @param [fetchImpl] - The fetch to use; the browser's by default.
 * @returns A function that stops following. Neither `onError` nor `onComplete` is called after it.
 */
export function subscribe<TResult, TVariables>(
  document: TypedDocumentNode<TResult, TVariables>,
  variables: TVariables,
  handlers: SubscriptionHandlers<TResult>,
  fetchImpl: FetchLike = (url, init) => fetch(url, init),
): () => void {
  const controller = new AbortController();
  const follow = async (): Promise<void> => {
    const response = await fetchImpl(GRAPHQL_ENDPOINT, {
      method: 'POST',
      headers: { accept: 'text/event-stream', 'content-type': 'application/json' },
      body: JSON.stringify({ query: print(document), variables }),
      signal: controller.signal,
    });
    const isStream = response.headers.get('content-type')?.startsWith('text/event-stream') ?? false;
    if (!isStream || response.body === null) {
      // A refusal before the stream starts, such as a bad document, is a plain GraphQL answer.
      resultOf<TResult>(await response.text());
      throw new RequestError(`The server did not open a stream (HTTP ${response.status}).`, '');
    }
    handlers.onOpen?.();
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      const read = readFrames(buffer + value);
      buffer = read.rest;
      for (const frame of read.frames) {
        if (frame.event === COMPLETE_EVENT) {
          await reader.cancel();
          return;
        }
        // A stream already read ahead may still hold frames after a stop: they are not heard.
        if (controller.signal.aborted) {
          return;
        }
        if (frame.event === NEXT_EVENT || frame.event === MESSAGE_EVENT) {
          handlers.onNext(resultOf<TResult>(frame.data));
        }
      }
    }
  };
  follow()
    .then(
      () => {
        if (!controller.signal.aborted) {
          handlers.onComplete();
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          handlers.onError(error);
        }
      },
    )
    // Closes the connection whichever way it ended, an error frame included.
    .finally(() => controller.abort());
  return () => controller.abort();
}
