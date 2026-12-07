/** The protocols an upstream can reach an address over. */
const HTTP_PROTOCOLS: readonly string[] = ['http:', 'https:'];

/**
 * Checks a URL typed for something an upstream reaches over HTTP: a provider's base URL, a remote server, a registry.
 *
 * @param value - The text typed.
 * @returns What is wrong with it, or undefined for an http or https URL.
 */
export function httpUrlError(value: string): string | undefined {
  const text = value.trim();
  const isHttp = URL.canParse(text) && HTTP_PROTOCOLS.includes(new URL(text).protocol);
  return isHttp ? undefined : 'Enter an http or https URL.';
}
