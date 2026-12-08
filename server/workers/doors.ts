import type { Router } from 'express';
import { notBuiltRouter } from '../http/not-built.ts';

/** Where the workers' doors are mounted (`_agents/design/worker-protocol.md`). */
export const WORKERS_PATH = '/workers';

/**
 * The doors workers dial in through: hello, channel, claim, and a run's events and finish. 501 until step 3.
 *
 * @returns The router, mounted at {@link WORKERS_PATH}.
 */
export function createWorkerDoors(): Router {
  return notBuiltRouter(WORKERS_PATH, 'step 3');
}
