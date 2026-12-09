import { DEFAULT_WORKSPACE } from '@/consts';

/** What ordering a workspace needs. */
interface Named {
  slug: string;
  name: string;
}

/**
 * Orders workspaces as the navigation lists them: the default workspace first, then the rest by name.
 *
 * @param workspaces - The workspaces, in any order.
 * @returns A sorted copy.
 */
export function orderWorkspaces<Workspace extends Named>(workspaces: readonly Workspace[]): Workspace[] {
  return [...workspaces].sort((a, b) => {
    const isADefault = a.slug === DEFAULT_WORKSPACE;
    const isBDefault = b.slug === DEFAULT_WORKSPACE;
    if (isADefault !== isBDefault) {
      return isADefault ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.slug.localeCompare(b.slug);
  });
}
