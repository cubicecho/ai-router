import { pipeline } from 'node:stream/promises';
import type { Response as ExpressResponse } from 'express';

// Sends an answer (a provider's, or a runner's) back to the caller as it came: status, the headers a client acts on,
// and the body byte for byte, a stream included.

/** The header that names the task a runner call continues, and that a runner's answer names its task in. */
export const TASK_ID_HEADER = 'x-task-id';
/** The answer headers passed back: what the body is, when the provider takes another call, and a runner's task. */
const PASSED_BACK_HEADERS = new Set(['content-type', 'cache-control', 'retry-after', 'retry-after-ms', TASK_ID_HEADER]);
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
 *
 * @remarks
 * The head is sent at once, so a stream's first event is not held back. When the body breaks off after that, there
 * is no status left to report with, so the connection is cut and the caller sees it.
 */
export async function relayAnswer(answer: Response, response: ExpressResponse): Promise<void> {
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
    await pipeline(answer.body, response);
  } catch {
    response.destroy();
  }
}
