import { errorMessage } from '@cubicecho/server-kit/graphql';
import type { Response as ExpressResponse } from 'express';
import { MS_PER_SECOND } from '../consts.ts';
import type { Provider } from '../db/tables/providers.ts';
import { PROVIDER_CALL_DEFAULTS } from '../defaults.ts';
import { JSON_CONTENT_TYPE, providerHeaders, providerUrl } from '../providers/reach.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { DoorFailure, refuse } from './failures.ts';
import { relayAnswer } from './relay.ts';

/** One call sent on to a provider. */
export interface ProviderCall {
  provider: Provider;
  /** Where under the provider's base URL the call goes, such as `chat/completions`: encoded, with any query. */
  path: string;
  /** The model as the provider names it; it replaces the body's `<provider>/<model>`. */
  model: string;
  /** The caller's body, as it came. */
  body: Record<string, unknown>;
  /** The caller's `Accept`, when it sent one. */
  accept: string | undefined;
  /** Opens the provider's key. */
  box: SecretBox;
  /** Aborts the call when the caller goes away. */
  callerGone: AbortSignal;
}

/**
 * Sends a call (a chat completion, embeddings, a response) on to its provider, and relays the answer: a stream untouched, a JSON answer as it came,
 * a provider's own error included.
 *
 * @param call - The provider, the path, the model, the body and the caller's signal.
 * @param response - The caller's response, not started.
 *
 * @remarks
 * A provider that can't be reached is a 502, and one that sends no headers within
 * `PROVIDER_CALL_DEFAULTS.responseTimeoutSeconds` a 504. A caller that left is answered nothing.
 */
export async function forwardToProvider(call: ProviderCall, response: ExpressResponse): Promise<void> {
  const { provider, box } = call;
  const request: RequestInit = {
    method: 'POST',
    headers: {
      ...providerHeaders(provider, box),
      accept: call.accept ?? JSON_CONTENT_TYPE,
      'content-type': JSON_CONTENT_TYPE,
    },
    body: JSON.stringify({ ...call.body, model: call.model }),
  };
  const url = providerUrl(provider, call.path);
  const timeoutSeconds = PROVIDER_CALL_DEFAULTS.responseTimeoutSeconds;
  await relayFromProvider({ provider, url, request, timeoutSeconds, callerGone: call.callerGone }, response);
}

/** One request sent to a provider, whose answer is relayed. */
export interface ProviderRequest {
  provider: Provider;
  /** Where it goes. */
  url: string;
  /** The method, headers (the key among them) and body. */
  request: RequestInit;
  /** How long the provider may take to send its headers, in seconds. */
  timeoutSeconds: number;
  /** Aborts the call when the caller goes away. */
  callerGone: AbortSignal;
}

/**
 * Sends a request to a provider and relays its answer as it came.
 *
 * @param sent - The provider, the URL, the request, its timeout and the caller's signal.
 * @param response - The caller's response, not started.
 *
 * @remarks
 * A provider that can't be reached is a 502, and one that sends no headers within the timeout a 504. A caller that
 * left is answered nothing.
 */
export async function relayFromProvider(sent: ProviderRequest, response: ExpressResponse): Promise<void> {
  const { provider, callerGone, timeoutSeconds } = sent;
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), timeoutSeconds * MS_PER_SECOND);
  let answer: Response;
  try {
    answer = await fetch(sent.url, { ...sent.request, signal: AbortSignal.any([callerGone, deadline.signal]) });
  } catch (error) {
    if (callerGone.aborted) {
      return;
    }
    if (deadline.signal.aborted) {
      const said = `Provider "${provider.name}" did not answer within ${timeoutSeconds} s.`;
      refuse(response, DoorFailure.UpstreamTimeout, said);
      return;
    }
    refuse(response, DoorFailure.UpstreamFailed, `Provider "${provider.name}" failed: ${errorMessage(error)}`);
    return;
  } finally {
    clearTimeout(timer);
  }
  await relayAnswer(answer, response);
}
