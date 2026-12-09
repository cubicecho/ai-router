import { DEFAULT_SPACE } from '@/consts';

/** What ordering a space needs. */
interface Named {
  slug: string;
  name: string;
}

/**
 * Orders spaces as the navigation lists them: the default space first, then the rest by name.
 *
 * @param spaces - The spaces, in any order.
 * @returns A sorted copy.
 */
export function orderSpaces<Space extends Named>(spaces: readonly Space[]): Space[] {
  return [...spaces].sort((a, b) => {
    const isADefault = a.slug === DEFAULT_SPACE;
    const isBDefault = b.slug === DEFAULT_SPACE;
    if (isADefault !== isBDefault) {
      return isADefault ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.slug.localeCompare(b.slug);
  });
}
