/** What a save does to a provider's sealed API key. */
export type ApiKeyChange = { kind: 'keep' } | { kind: 'set'; apiKey: string } | { kind: 'clear' };

/**
 * Reads the API key fields of the provider dialog as the change to send.
 *
 * @param typed - What was typed in the key box. The key is never served, so the box starts empty.
 * @param isClearing - Whether "Remove the key" is on.
 * @returns `clear` when removing, `set` when a key was typed, and `keep` when the box was left empty.
 */
export function apiKeyChangeOf(typed: string, isClearing: boolean): ApiKeyChange {
  if (isClearing) {
    return { kind: 'clear' };
  }
  const apiKey = typed.trim();
  return apiKey === '' ? { kind: 'keep' } : { kind: 'set', apiKey };
}
