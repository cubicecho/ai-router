import { randomBytes } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { settings } from '../db/tables/settings.ts';
import { SEALING_DEFAULTS } from '../defaults.ts';

/**
 * Finds the key secrets are sealed with: `AI_ROUTER_SECRET_KEY` when set, otherwise the one kept in the `settings`
 * row, made on the first start that needed it.
 *
 * @param db - The migrated database.
 * @param configured - `AI_ROUTER_SECRET_KEY`, or null when unset.
 * @returns The sealing key.
 */
export async function resolveSealingKey(db: DB, configured: string | null): Promise<string> {
  if (configured !== null) {
    return configured;
  }
  const generated = randomBytes(SEALING_DEFAULTS.generatedKeyBytes).toString('hex');
  // Two starts racing keep the first key written: the row is a singleton, and an existing key is never replaced.
  await db.insert(settings).values({ sealingKey: generated }).onConflictDoNothing({ target: settings.singleton });
  await db
    .update(settings)
    .set({ sealingKey: generated })
    .where(and(eq(settings.singleton, true), isNull(settings.sealingKey)));
  const [row] = await db.select({ sealingKey: settings.sealingKey }).from(settings).limit(1);
  if (row?.sealingKey == null) {
    throw new Error('The settings row has no sealing key after it was written.');
  }
  return row.sealingKey;
}
