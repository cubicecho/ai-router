import { Router } from 'express';
import type { DB } from '../db/client.ts';
import { createModelsDoor, type RunnerChat } from '../models/door.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { createToolsDoor, type ExtraTools } from '../tools/door.ts';

/** Where a workspace's doors are mounted; `:workspace` is its slug. */
export const WORKSPACE_DOORS_PATH = '/s/:workspace';

/** What the workspace doors are built from. */
export interface WorkspaceDoorsDeps {
  db: DB;
  box: SecretBox;
  /** The tasks as models on `/v1`, beside the providers'. */
  runnerChat?: RunnerChat;
  /** The tasks' tools on `/mcp`, beside the servers'. */
  extraTools?: ExtraTools;
}

/** The workspace doors' router, and how to close what they keep open. */
export type WorkspaceDoors = Router & {
  /** Closes the doors' open connections and children. Called once, on shutdown. */
  close: () => Promise<void>;
};

/**
 * A workspace's doors for apps and workers: `/v1` (OpenAI-compatible models and runners) and `/mcp` (its servers' tools
 * and its tasks).
 *
 * @param deps - The database, the secret box and the hooks the tasks plug in.
 * @returns The router, mounted at {@link WORKSPACE_DOORS_PATH}, with `close` for shutdown.
 */
export function createWorkspaceDoors({ db, box, runnerChat, extraTools }: WorkspaceDoorsDeps): WorkspaceDoors {
  const router = Router({ mergeParams: true });
  router.use('/v1', createModelsDoor({ db, box, ...(runnerChat === undefined ? {} : { runnerChat }) }));
  const tools = createToolsDoor({ db, box, ...(extraTools === undefined ? {} : { extraTools }) });
  router.use('/mcp', tools);
  return Object.assign(router, { close: tools.close });
}
