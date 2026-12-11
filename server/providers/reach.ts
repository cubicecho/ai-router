import type { Provider } from '../db/tables/providers.ts';
import { openEntries, type SecretBox } from '../secrets/secret-box.ts';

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

/** A trailing `/v1` on a base URL, which a server's own routes (llama.cpp's `/props`) sit beside. */
const OPENAI_PATH_SUFFIX = /\/v1$/;

/**
 * Joins the server root behind a provider's base URL and a path under it, for a server's own routes beside its
 * OpenAI API, such as llama.cpp's `/props`.
 *
 * @param provider - The provider, such as one at `http://gpu:8080/v1/`.
 * @param path - The path under the root, without a leading slash, such as `props?model=qwen`.
 * @returns The base URL less its trailing slashes and then one trailing `/v1`, joined to the path:
 *   `http://gpu:8080/props?model=qwen`. A base URL that ends in no `/v1` is used as it is.
 */
export function providerRootUrl(provider: Provider, path: string): string {
  return `${provider.baseUrl.replace(/\/+$/, '').replace(OPENAI_PATH_SUFFIX, '')}/${path}`;
}

/**
 * The headers every call to a provider carries: `accept`, its key as a bearer token when one is set, then its own
 * headers, which replace either of those they name.
 *
 * @param provider - The provider.
 * @param box - Opens its sealed key and headers.
 * @returns Lower-cased header names. The key and the headers are opened here and go nowhere else.
 * @throws {@link SealedValueError} when the key or a header can't be opened with this box's key.
 */
export function providerHeaders(provider: Provider, box: SecretBox): Record<string, string> {
  const headers: Record<string, string> = { accept: JSON_CONTENT_TYPE };
  if (provider.apiKeySealed !== null) {
    headers.authorization = `Bearer ${box.open(provider.apiKeySealed)}`;
  }
  return { ...headers, ...openEntries(box, provider.headersSealed) };
}
