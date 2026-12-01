/**
 * Reads the message of any caught value, as server-kit's `errorMessage` does. That one is in the entry that loads Yoga,
 * which the worker package must not carry.
 *
 * @param error - Whatever was thrown.
 * @returns `error.message` for an Error, otherwise the value as text.
 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
