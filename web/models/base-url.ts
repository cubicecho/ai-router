/** The protocols llm-router can reach a provider over. */
const HTTP_PROTOCOLS: readonly string[] = ['http:', 'https:'];

/**
 * Checks a provider's base URL as typed.
 *
 * @param value - The text typed.
 * @returns What is wrong with it, or undefined for an http or https URL.
 *
 * @remarks
 * The same check as `httpUrlError` in `web/tools/shapes.ts`, since areas don't import each other.
 */
export function baseUrlError(value: string): string | undefined {
  const text = value.trim();
  const isHttp = URL.canParse(text) && HTTP_PROTOCOLS.includes(new URL(text).protocol);
  return isHttp ? undefined : 'Enter an http or https URL.';
}
