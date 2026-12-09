/** What a workspace's slug may be, as `ck_workspaces_slug` checks it. */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Checks a slug typed for a new workspace.
 *
 * @param value - The text typed.
 * @returns What is wrong with it, or undefined.
 */
export function slugError(value: string): string | undefined {
  return SLUG_PATTERN.test(value.trim())
    ? undefined
    : 'Lower-case letters, digits and dashes, starting with a letter or digit.';
}

/**
 * Suggests a slug from a workspace's name.
 *
 * @param name - The name typed.
 * @returns Such as `my-workspace` for "My workspace!".
 */
export function slugFromName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
