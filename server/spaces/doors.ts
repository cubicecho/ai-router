import { Router } from 'express';
import type { DB } from '../db/client.ts';
import { createModelsDoor, type RunnerChat } from '../models/door.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { createToolsDoor, type ExtraTools } from '../tools/door.ts';

/** Where a space's doors are mounted; `:space` is its slug. */
export const SPACE_DOORS_PATH = '/s/:space';

/** What the space doors are built from. */
export interface SpaceDoorsDeps {
  db: DB;
  box: SecretBox;
  /** The tasks as models on `/v1`, beside the providers'. */
  runnerChat?: RunnerChat;
  /** The tasks' tools on `/mcp`, beside the servers'. */
  extraTools?: ExtraTools;
}

/** The space doors' router, and how to close what they keep open. */
export type SpaceDoors = Router & {
  /** Closes the doors' open connections and children. Called once, on shutdown. */
  close: () => Promise<void>;
};

/**
 * A space's doors for apps and workers: `/v1` (OpenAI-compatible models and runners) and `/mcp` (its servers' tools
 * and its tasks).
 *
 * @param deps - The database, the secret box and the hooks the tasks plug in.
 * @returns The router, mounted at {@link SPACE_DOORS_PATH}, with `close` for shutdown.
 */
export function createSpaceDoors({ db, box, runnerChat, extraTools }: SpaceDoorsDeps): SpaceDoors {
  const router = Router({ mergeParams: true });
  router.use('/v1', createModelsDoor({ db, box, ...(runnerChat === undefined ? {} : { runnerChat }) }));
  const tools = createToolsDoor({ db, box, ...(extraTools === undefined ? {} : { extraTools }) });
  router.use('/mcp', tools);
  return Object.assign(router, { close: tools.close });
}
