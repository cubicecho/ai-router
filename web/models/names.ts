/** A router name: the rule the server checks, so the form can say so before it asks. */
export const NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

/** What a name may hold, as a person reads it. */
export const NAME_HINT = 'Lowercase letters, digits, dots, dashes and underscores, starting with a letter or digit.';

/** The longest name or slug the router takes. */
const NAME_MAX_LENGTH = 64;

/**
 * Derives a slug from a display name, as llm-router does when none is typed.
 *
 * @param name - The display name.
 * @returns Lowercase, with each run of other characters as one dash, and no leading or trailing dash or dot; empty
 * when the name has no usable characters.
 */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/[-.]+$/, '')
    .slice(0, NAME_MAX_LENGTH);
}

/**
 * The path a workspace's clients use as their OpenAI base URL, under llm-router's own address.
 *
 * @param slug - The workspace's slug.
 * @returns Such as `/w/team/v1`.
 */
export function workspacePath(slug: string): string {
  return `/w/${slug}/v1`;
}
