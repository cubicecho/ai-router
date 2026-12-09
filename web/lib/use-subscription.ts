import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { useEffect, useRef, useState } from 'react';
import { SUBSCRIPTION_DEFAULTS } from '@/defaults';
import { subscribe } from './subscribe.ts';

/** Where following a subscription stands. */
export const LiveState = {
  /** Opening the stream. */
  Connecting: 'connecting',
  /** The stream is open. */
  Live: 'live',
  /** The stream broke or ended; it opens again shortly. */
  Reconnecting: 'reconnecting',
} as const;
export type LiveState = (typeof LiveState)[keyof typeof LiveState];

/** Who hears a followed subscription. */
export interface LiveHandlers<TResult> {
  /** Each result, in order. */
  onNext: (data: TResult) => void;
  /**
   * The stream is open, the first time or again after a break: read what may have changed while it was not, since a
   * subscription tells only what happens after it opens.
   */
  onOpen?: () => void;
}

/**
 * Follows a subscription for as long as the component is mounted, opening it again after a break or an end.
 *
 * @typeParam TResult - What each result holds.
 * @typeParam TVariables - What the subscription takes.
 * @param document - The subscription, from codegen.
 * @param variables - Its variables. Compared by value: a new object with the same values keeps the stream.
 * @param handlers - Who hears it. The latest are called; changing them does not reopen the stream.
 * @param [isEnabled] - Whether to follow at all.
 * @returns Where it stands.
 */
export function useSubscription<TResult, TVariables>(
  document: TypedDocumentNode<TResult, TVariables>,
  variables: TVariables,
  handlers: LiveHandlers<TResult>,
  isEnabled = true,
): LiveState {
  const [state, setState] = useState<LiveState>(LiveState.Connecting);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const key = JSON.stringify(variables);

  useEffect(() => {
    if (!isEnabled) {
      return;
    }
    const held: TVariables = JSON.parse(key);
    let stop = () => {};
    let timer: number | null = null;
    let isOver = false;
    const open = () => {
      stop = subscribe(document, held, {
        onOpen: () => {
          setState(LiveState.Live);
          handlersRef.current.onOpen?.();
        },
        onNext: (data) => handlersRef.current.onNext(data),
        onError: () => again(),
        onComplete: () => again(),
      });
    };
    const again = () => {
      if (isOver) {
        return;
      }
      setState(LiveState.Reconnecting);
      timer = window.setTimeout(open, SUBSCRIPTION_DEFAULTS.reconnectMs);
    };
    setState(LiveState.Connecting);
    open();
    return () => {
      isOver = true;
      stop();
      if (timer !== null) {
        window.clearTimeout(timer);
      }
    };
  }, [document, key, isEnabled]);

  return state;
}
