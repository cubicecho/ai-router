import { errorMessage } from '@cubicecho/server-kit/graphql';
import type { Response as ExpressResponse } from 'express';
import { MS_PER_SECOND } from '../consts.ts';
import type { Provider } from '../db/tables/providers.ts';
import { PROVIDER_CALL_DEFAULTS } from '../defaults.ts';
import { JSON_CONTENT_TYPE, providerHeaders, providerUrl } from '../providers/reach.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import type { UsageLog } from '../usage/log.ts';
import { createUsageReader } from '../usage/reader.ts';
import { DoorFailure, refuse } from './failures.ts';
import { relayAnswer } from './relay.ts';
import { readStreamUsageAnswer, type StreamUsageRefusals, withStreamUsage } from './stream-usage.ts';

/** The content type of a server-sent event stream. */
const EVENT_STREAM_TYPE = 'text/event-stream';

/** How a forwarded call is counted. */
export interface CallCounting {
  /** Where the answered call is counted. */
  usage: UsageLog;
  /** The providers that refused `stream_options.include_usage`. */
  refusals: StreamUsageRefusals;
  /** The slug of the workspace the call came through (`/v1/w/<slug>`); null for a call on `/v1` itself. */
  workspaceSlug: string | null;
  /** The largest JSON answer read for its token counts, in bytes. */
  maxReadBodyBytes: number;
}

/** One call sent on to a provider. */
export interface ProviderCall {
  provider: Provider;
  /** Where under the provider's base URL the call goes, such as `chat/completions`: encoded, with any query. */
  path: string;
  /** The path under `/v1` as the caller named it, decoded, with no query: what tells a streamed completion. */
  route: string;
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
  /** How the answered call is counted. */
  counting: CallCounting;
}

/**
 * Sends a call (a chat completion, embeddings, a response) on to its provider, relays the answer, and counts it: a
 * stream untouched, a JSON answer as it came, a provider's own error included.
 *
 * @param call - The provider, the path, the model, the body, the caller's signal and how the call is counted.
 * @param response - The caller's response, not started.
 *
 * @remarks
 * A provider that can't be reached is a 502, and one that sends no headers within
 * `PROVIDER_CALL_DEFAULTS.responseTimeoutSeconds` a 504. A caller that left is answered nothing.
 *
 * A streamed completion is sent with `stream_options.include_usage` unless the caller chose (`stream-usage.ts`). A 2xx
 * answer is counted once its body has gone by, with the token counts it reported; nothing else is counted.
 */
export async function forwardToProvider(call: ProviderCall, response: ExpressResponse): Promise<void> {
  const { provider, box, counting } = call;
  const bare = { ...call.body, model: call.model };
  const sent = counting.refusals.has(provider) ? bare : withStreamUsage(call.route, bare);
  const ask = (body: Record<string, unknown>): Promise<Response | undefined> =>
    askProvider(
      {
        provider,
        url: providerUrl(provider, call.path),
        request: {
          method: 'POST',
          headers: {
            ...providerHeaders(provider, box),
            accept: call.accept ?? JSON_CONTENT_TYPE,
            'content-type': JSON_CONTENT_TYPE,
          },
          body: JSON.stringify(body),
        },
        timeoutSeconds: PROVIDER_CALL_DEFAULTS.responseTimeoutSeconds,
        callerGone: call.callerGone,
      },
      response,
    );
  let answer = await ask(sent);
  const hasAddedUsage = sent !== bare;
  if (answer !== undefined && hasAddedUsage) {
    const read = await readStreamUsageAnswer(answer);
    if (read.refused) {
      counting.refusals.add(provider);
      console.warn(
        `[models] provider "${provider.name}" refused stream_options.include_usage; its streams are sent without it from now on, and count no tokens.`,
      );
      answer = await ask(bare);
    } else {
      answer = read.answer;
    }
  }
  if (answer === undefined) {
    return;
  }
  if (!answer.ok) {
    await relayAnswer(answer, response);
    return;
  }
  const isEventStream = answer.headers.get('content-type')?.includes(EVENT_STREAM_TYPE) ?? false;
  const reader = createUsageReader(isEventStream, counting.maxReadBodyBytes);
  await relayAnswer(answer, response, reader.push);
  counting.usage.record({
    providerId: provider.id,
    model: call.model,
    workspaceSlug: counting.workspaceSlug,
    reported: reader.result() ?? null,
  });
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
 * Sends a request to a provider and waits for its answer's headers, refusing the caller when there is none.
 *
 * @param sent - The provider, the URL, the request, its timeout and the caller's signal.
 * @param response - The caller's response, not started: refused with a 502 or 504 when the provider fails.
 * @returns The answer, headers received; undefined when the caller was answered (or left) instead.
 */
async function askProvider(sent: ProviderRequest, response: ExpressResponse): Promise<Response | undefined> {
  const { provider, callerGone, timeoutSeconds } = sent;
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), timeoutSeconds * MS_PER_SECOND);
  try {
    return await fetch(sent.url, { ...sent.request, signal: AbortSignal.any([callerGone, deadline.signal]) });
  } catch (error) {
    if (callerGone.aborted) {
      return undefined;
    }
    if (deadline.signal.aborted) {
      const said = `Provider "${provider.name}" did not answer within ${timeoutSeconds} s.`;
      refuse(response, DoorFailure.UpstreamTimeout, said);
      return undefined;
    }
    refuse(response, DoorFailure.UpstreamFailed, `Provider "${provider.name}" failed: ${errorMessage(error)}`);
    return undefined;
  } finally {
    clearTimeout(timer);
  }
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
  const answer = await askProvider(sent, response);
  if (answer !== undefined) {
    await relayAnswer(answer, response);
  }
}
