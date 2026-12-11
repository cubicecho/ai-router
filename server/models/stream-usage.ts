import { HttpStatus } from '@cubicecho/server-kit/http';
import type { Provider } from '../db/tables/providers.ts';

// `stream_options.include_usage`: a streamed completion reports its token counts in a last chunk only when asked, so
// the door asks, unless the caller chose. A provider that refuses the field is asked again without it, and not asked
// again until a restart. The usage chunk is passed on to the caller as it came, whether or not they asked for it: a
// chunk with no choices, which OpenAI's clients skip.

/** Paths under `/v1` whose streams report token counts only when `stream_options.include_usage` asks. */
const STREAM_USAGE_ROUTES = new Set(['chat/completions', 'completions']);

/** What a provider's refusal names when it is `stream_options.include_usage` it will not take. */
const REFUSES_STREAM_USAGE = /stream_options|include_usage/i;

/** The providers that refused `stream_options.include_usage`, so the door stops adding it for them. */
export interface StreamUsageRefusals {
  /** Tells whether the provider refused the field at the base URL it has now. */
  has: (provider: Provider) => boolean;
  /** Remembers that the provider refused the field. */
  add: (provider: Provider) => void;
}

/**
 * Builds an empty set of refusals, kept in memory.
 *
 * @returns The set. A provider moved to another base URL may be another server, and is asked again; a restart
 *   forgets them all, and each costs one refused call to learn again.
 */
export function createStreamUsageRefusals(): StreamUsageRefusals {
  /** Provider id → the base URL it refused at. */
  const refusedAt = new Map<string, string>();
  return {
    has: (provider) => refusedAt.get(provider.id) === provider.baseUrl,
    add: (provider) => {
      refusedAt.set(provider.id, provider.baseUrl);
    },
  };
}

/**
 * Asks for token counts at the end of a streamed completion, which providers leave out unless asked.
 *
 * @param route - The path under `/v1`, such as `chat/completions`, with no query.
 * @param body - The body about to be sent to the provider.
 * @returns The body with `stream_options.include_usage: true`, or the same object when it is no streamed completion
 *   or the caller already chose.
 */
export function withStreamUsage(route: string, body: Record<string, unknown>): Record<string, unknown> {
  const isStreamedCompletion = STREAM_USAGE_ROUTES.has(route) && body.stream === true;
  if (!isStreamedCompletion) {
    return body;
  }
  const { stream_options: given } = body;
  const options = typeof given === 'object' && given !== null && !Array.isArray(given) ? given : {};
  const hasCallerChosen = 'include_usage' in options;
  return hasCallerChosen ? body : { ...body, stream_options: { ...options, include_usage: true } };
}

/** What a provider said to a call the door added `stream_options.include_usage` to. */
export type StreamUsageAnswer = { refused: true } | { refused: false; answer: Response };

/**
 * Tells whether an answer refuses the `stream_options.include_usage` the door added.
 *
 * @param answer - The provider's answer, headers received.
 * @returns Refused for a 4xx whose body names `stream_options` or `include_usage`; otherwise the answer, whole again
 *   when its body had to be read.
 */
export async function readStreamUsageAnswer(answer: Response): Promise<StreamUsageAnswer> {
  const isRequestRefused = answer.status >= HttpStatus.BadRequest && answer.status < HttpStatus.InternalServerError;
  if (!isRequestRefused) {
    return { refused: false, answer };
  }
  const text = await answer.text();
  if (REFUSES_STREAM_USAGE.test(text)) {
    return { refused: true };
  }
  return { refused: false, answer: new Response(text, { status: answer.status, headers: answer.headers }) };
}
