import { ErrorCode as KitErrorCode } from '@cubicecho/server-kit/graphql';
import { GraphQLError } from 'graphql';

export {
  badInput,
  conflict,
  errorMessage,
  forbidden,
  notFound,
  rateLimited,
  tooComplex,
  unauthenticated,
} from '@cubicecho/server-kit/graphql';

/** The `extensions.code` values clients branch on: server-kit's, and the router's own. */
export const ErrorCode = {
  ...KitErrorCode,
  UpstreamFailed: 'UPSTREAM_FAILED',
  /** The router's own failure, as Yoga masks one. Its log says why. */
  Internal: 'INTERNAL_SERVER_ERROR',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/**
 * Builds the error for a provider the router asked on the caller's behalf: unreachable, slow, or answering wrongly.
 *
 * @param message - What the caller is told.
 * @returns The error, coded `ErrorCode.UpstreamFailed`.
 */
export function upstreamFailed(message: string): GraphQLError {
  return new GraphQLError(message, { extensions: { code: ErrorCode.UpstreamFailed } });
}
