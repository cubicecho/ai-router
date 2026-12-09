/** What a provider's or a server's name may be: it is a prefix in `<provider>/<model>` and `<server>__<tool>`. */
export const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** What the name field says about it. */
export const NAME_HINT = 'Letters, digits, dashes and underscores, starting with a letter or digit.';

/**
 * Checks a name typed for a provider or a server.
 *
 * @param value - The text typed.
 * @returns What is wrong with it, or undefined.
 */
export function nameError(value: string): string | undefined {
  return NAME_PATTERN.test(value.trim()) ? undefined : NAME_HINT;
}
