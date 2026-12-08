import type { Provider } from '../db/tables/providers.ts';
import type { SecretBox } from '../secrets/secret-box.ts';

// How the app reaches a provider: its URLs and the headers every call carries.

/** The media type of a JSON body. */
export const JSON_CONTENT_TYPE = 'application/json';

/**
 * Joins a provider's base URL and a path under it.
 *
 * @param provider - The provider, whose `baseUrl` may end in a slash.
 * @param path - The path under it, without a leading slash, such as `chat/completions`.
 * @returns The full URL.
 */
export function providerUrl(provider: Provider, path: string): string {
  return `${provider.baseUrl.replace(/\/+$/, '')}/${path}`;
}

/**
 * The headers every call to a provider carries: `accept`, and its key as a bearer token when one is set.
 *
 * @param provider - The provider.
 * @param box - Opens its sealed key.
 * @returns Lower-cased header names. The key is opened here and goes nowhere else.
 * @throws {@link SealedValueError} when the key can't be opened with this box's key.
 */
export function providerHeaders(provider: Provider, box: SecretBox): Record<string, string> {
  const headers: Record<string, string> = { accept: JSON_CONTENT_TYPE };
  if (provider.apiKeySealed !== null) {
    headers.authorization = `Bearer ${box.open(provider.apiKeySealed)}`;
  }
  return headers;
}
