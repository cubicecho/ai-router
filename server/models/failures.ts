import {
  HttpStatus,
  ModelFailure,
  OpenAiErrorType,
  type OpenAiFailure,
  openAiErrorBody,
} from '@cubicecho/server-kit/http';
import type { Response } from 'express';

/** What the models door answers itself, in OpenAI's words: the kit's failures and the door's own. */
export const DoorFailure = {
  ...ModelFailure,
  /** The door itself failed. */
  Internal: { status: HttpStatus.InternalServerError, type: OpenAiErrorType.Api, code: 'internal_error' },
  /** A pool was named whose targets' providers are all off, or which has no targets. */
  NoTarget: { status: HttpStatus.ServiceUnavailable, type: OpenAiErrorType.Api, code: 'no_target' },
} as const satisfies Record<string, OpenAiFailure>;

/**
 * Answers a failure with OpenAI's error envelope.
 *
 * @param response - The response, not started.
 * @param failure - What went wrong: its status, type and code.
 * @param message - What the caller is told.
 * @param param - The request field it is about, when there is one.
 */
export function refuse(response: Response, failure: OpenAiFailure, message: string, param?: string): void {
  response.status(failure.status).json(openAiErrorBody(failure, message, param ?? null));
}
