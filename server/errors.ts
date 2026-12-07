// How the server refuses a request: GraphQL's error format, with one of its own codes in `extensions.code`. An
// upstream's answer is relayed unchanged, with the upstream's own codes.

/** The codes the server's own refusals carry, beside the upstreams' own. */
export const ErrorCode = {
  /** Nobody is signed in: the UI sends people to sign-in on it. */
  Unauthenticated: 'UNAUTHENTICATED',
  /** No such upstream. */
  NotFound: 'NOT_FOUND',
  /** The operation isn't one of the UI's. */
  UnknownOperation: 'UNKNOWN_OPERATION',
  /** This deployment doesn't name the upstream's URL. */
  UpstreamUnset: 'UPSTREAM_UNSET',
  /** The upstream couldn't be reached, or answered with something other than GraphQL. */
  UpstreamFailed: 'UPSTREAM_FAILED',
  /** The request itself couldn't be read: not JSON, or too large. */
  BadRequest: 'BAD_REQUEST',
  /** This server failed; the error is in its log. */
  InternalServerError: 'INTERNAL_SERVER_ERROR',
} as const;

/** One of {@link ErrorCode}'s values. */
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** A GraphQL answer carrying one of the server's refusals. */
export interface ErrorBody {
  errors: { message: string; extensions: { code: ErrorCode } }[];
}

/**
 * A GraphQL answer carrying one error.
 *
 * @param message - What went wrong.
 * @param code - Its code.
 * @returns The body.
 */
export function errorBody(message: string, code: ErrorCode): ErrorBody {
  return { errors: [{ message, extensions: { code } }] };
}
