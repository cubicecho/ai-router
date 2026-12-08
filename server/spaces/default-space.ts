import type { DB } from '../db/client.ts';
import { spaces } from '../db/tables/spaces.ts';
import { FIRST_START_DEFAULTS } from '../defaults.ts';

/**
 * Creates the `default` space when there is no space at all, so a fresh install has somewhere to put tasks.
 *
 * @param db - The migrated database.
 * @returns Whether it made one.
 */
export async function ensureDefaultSpace(db: DB): Promise<boolean> {
  const [existing] = await db.select({ id: spaces.id }).from(spaces).limit(1);
  if (existing !== undefined) {
    return false;
  }
  const made = await db
    .insert(spaces)
    .values({ slug: FIRST_START_DEFAULTS.defaultSpaceSlug, name: FIRST_START_DEFAULTS.defaultSpaceName })
    .onConflictDoNothing({ target: spaces.slug })
    .returning({ id: spaces.id });
  return made.length > 0;
}
