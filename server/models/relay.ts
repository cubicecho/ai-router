import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Response as ExpressResponse } from 'express';

// Sends an answer (a provider's, or a runner's) back to the caller as it came: status, the headers a client acts on,
// and the body byte for byte, a stream included.

/** The answer headers passed back: what the body is, and when the provider takes another call. */
const PASSED_BACK_HEADERS = new Set(['content-type', 'cache-control', 'retry-after', 'retry-after-ms']);
/** The start of a provider's rate-limit headers, passed back too: `x-ratelimit-remaining-tokens`. */
const RATE_LIMIT_HEADER_PREFIX = 'x-ratelimit-';

/**
 * Tells whether an answer header goes back to the caller.
 *
 * @param name - The header's name, lower-cased as fetch gives it.
 * @returns True for the content type, caching, retry, rate-limit and task headers.
 */
function isPassedBack(name: string): boolean {
  return PASSED_BACK_HEADERS.has(name) || name.startsWith(RATE_LIMIT_HEADER_PREFIX);
}

/**
 * Relays an answer to the caller.
 *
 * @param answer - The answer, headers received.
 * @param response - The caller's response, not started.
 * @param watch - Shown each chunk of the body as it goes by, such as the usage reader; the bytes go on unchanged.
 *
 * @remarks
 * The head is sent at once, so a stream's first event is not held back. When the body breaks off after that, there
 * is no status left to report with, so the connection is cut and the caller sees it.
 */
export async function relayAnswer(
  answer: Response,
  response: ExpressResponse,
  watch?: (chunk: Uint8Array) => void,
): Promise<void> {
  response.status(answer.status);
  answer.headers.forEach((value, name) => {
    if (isPassedBack(name)) {
      response.setHeader(name, value);
    }
  });
  response.flushHeaders();
  if (answer.body === null) {
    response.end();
    return;
  }
  try {
    if (watch === undefined) {
      await pipeline(answer.body, response);
    } else {
      await pipeline(answer.body, tap(watch), response);
    }
  } catch {
    response.destroy();
  }
}

/**
 * A pass-through stream that shows each chunk to a watcher.
 *
 * @param watch - Shown each chunk.
 * @returns The stream; the bytes it sends on are the ones it was given.
 */
function tap(watch: (chunk: Uint8Array) => void): Transform {
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      watch(chunk);
      done(null, chunk);
    },
  });
}
