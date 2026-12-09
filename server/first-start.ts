import type { DB } from './db/client.ts';
import { resolveSealingKey } from './secrets/sealing-key.ts';
import { createSecretBox, type SecretBox } from './secrets/secret-box.ts';
import { ensureDefaultWorkspace } from './workspaces/default-workspace.ts';

/** What every start does once the database is migrated, and what it found. */
export interface Started {
  /** Seals and opens the app's secrets. */
  box: SecretBox;
  /** Whether this start made the `default` workspace. */
  madeDefaultWorkspace: boolean;
}

/**
 * Readies a migrated database: the sealing key (made on the first start when `AI_ROUTER_SECRET_KEY` is unset), and
 * the `default` workspace when there is none. Safe to run on every start.
 *
 * @param db - The migrated database.
 * @param secretKey - `AI_ROUTER_SECRET_KEY`, or null when unset.
 * @returns The secret box and what was made.
 */
export async function firstStart(db: DB, secretKey: string | null): Promise<Started> {
  const sealingKey = await resolveSealingKey(db, secretKey);
  const madeDefaultWorkspace = await ensureDefaultWorkspace(db);
  return { box: createSecretBox(sealingKey), madeDefaultWorkspace };
}
