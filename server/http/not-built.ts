import { type RequestHandler, Router } from 'express';
import { HTTP_NOT_IMPLEMENTED } from '../consts.ts';

/** The code a door that is not built yet answers with. */
export const NOT_BUILT_CODE = 'NOT_IMPLEMENTED';

/**
 * Answers every request with 501, saying which step builds the door.
 *
 * @param door - The door, as people say it, such as `/s/<space>/v1`.
 * @param step - The build step that brings it, such as `step 2`.
 * @returns The handler.
 */
export function notBuiltYet(door: string, step: string): RequestHandler {
  return (_request, response) => {
    response
      .status(HTTP_NOT_IMPLEMENTED)
      .json({ error: `${door} is not built yet: it comes in ${step}.`, code: NOT_BUILT_CODE });
  };
}

/**
 * A router that answers every path under it with {@link notBuiltYet}.
 *
 * @param door - The door, as people say it.
 * @param step - The build step that brings it.
 * @returns The router.
 */
export function notBuiltRouter(door: string, step: string): Router {
  const router = Router({ mergeParams: true });
  router.use(notBuiltYet(door, step));
  return router;
}
