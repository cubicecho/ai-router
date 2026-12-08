import type { Router } from 'express';
import { notBuiltRouter } from '../http/not-built.ts';

/** Where the runs' live streams are mounted. */
export const RUNS_PATH = '/runs';

/**
 * The doors the UI follows a run through, live. 501 until step 3.
 *
 * @returns The router, mounted at {@link RUNS_PATH}.
 */
export function createRunDoors(): Router {
  return notBuiltRouter(RUNS_PATH, 'step 3');
}
