import { Router } from 'express';
import { notBuiltRouter } from '../http/not-built.ts';

/** Where a space's doors are mounted; `:space` is its slug. */
export const SPACE_DOORS_PATH = '/s/:space';

/**
 * A space's doors for apps and workers: `/v1` (OpenAI-compatible models and runners) and `/mcp` (its servers' tools
 * and its tasks). Both answer 501 until their step.
 *
 * @returns The router, mounted at {@link SPACE_DOORS_PATH}.
 */
export function createSpaceDoors(): Router {
  const router = Router({ mergeParams: true });
  router.use('/v1', notBuiltRouter('/s/<space>/v1', 'step 2'));
  router.use('/mcp', notBuiltRouter('/s/<space>/mcp', 'step 2'));
  return router;
}
