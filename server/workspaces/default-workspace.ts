import type { DB } from '../db/client.ts';
import { workspaces } from '../db/tables/workspaces.ts';
import { FIRST_START_DEFAULTS } from '../defaults.ts';

/**
 * Creates the `default` workspace when there is no workspace at all, so a fresh install has somewhere to put tasks.
 *
 * @param db - The migrated database.
 * @returns Whether it made one.
 */
export async function ensureDefaultWorkspace(db: DB): Promise<boolean> {
  const [existing] = await db.select({ id: workspaces.id }).from(workspaces).limit(1);
  if (existing !== undefined) {
    return false;
  }
  const made = await db
    .insert(workspaces)
    .values({ slug: FIRST_START_DEFAULTS.defaultWorkspaceSlug, name: FIRST_START_DEFAULTS.defaultWorkspaceName })
    .onConflictDoNothing({ target: workspaces.slug })
    .returning({ id: workspaces.id });
  return made.length > 0;
}
