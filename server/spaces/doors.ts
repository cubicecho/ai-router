import { Router } from 'express';
import { notBuiltRouter } from '../http/not-built.ts';
import { createModelsDoor, type ModelsDoorDeps } from '../models/door.ts';

/** Where a space's doors are mounted; `:space` is its slug. */
export const SPACE_DOORS_PATH = '/s/:space';

/** What a space's doors talk to. */
export type SpaceDoorsDeps = ModelsDoorDeps;

/**
 * A space's doors for apps and workers: `/v1` (OpenAI-compatible models and runners) and `/mcp` (its servers' tools
 * and its tasks, 501 until its step).
 *
 * @param deps - The database, the secret box, and the hooks the tasks plug in.
 * @returns The router, mounted at {@link SPACE_DOORS_PATH}.
 */
export function createSpaceDoors(deps: SpaceDoorsDeps): Router {
  const router = Router({ mergeParams: true });
  router.use('/v1', createModelsDoor(deps));
  router.use('/mcp', notBuiltRouter('/s/<space>/mcp', 'step 2'));
  return router;
}
