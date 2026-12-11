import { headersError } from '../lib/http-headers.ts';
import { duplicateKeys, type KeyValueRow } from '../lib/key-value.ts';
import { addedTwiceError, missingValueError, type ServerKindValue, type StoredSecret } from './server-draft.ts';

/** What a server's secrets are called, by kind: a URL's headers, a command's environment. */
export const SECRETS_WORDS = {
  url: { many: 'headers', one: 'header', key: 'Name', add: 'Add header', field: 'Headers', more: 'More headers' },
  command: {
    many: 'environment',
    one: 'variable',
    key: 'Variable',
    add: 'Add variable',
    field: 'Environment',
    more: 'More variables',
  },
} as const satisfies Record<ServerKindValue, Record<string, string>>;

/**
 * Checks the secret rows added to a server, or to a workspace's overrides of one.
 *
 * @param rows - The rows typed.
 * @param stored - The names stored already.
 * @param kind - The server's kind.
 * @returns What is wrong with the first bad row, or undefined.
 */
export function secretsError(
  rows: readonly KeyValueRow[],
  stored: readonly StoredSecret[],
  kind: ServerKindValue,
): string | undefined {
  const words = SECRETS_WORDS[kind];
  const twice = addedTwiceError(rows, stored, words.one);
  if (twice !== undefined) {
    return twice;
  }
  if (kind === 'url') {
    const error = headersError(rows);
    if (error !== undefined) {
      return error;
    }
  } else if (duplicateKeys(rows).length > 0) {
    return 'Each variable may be set once.';
  }
  return missingValueError(rows, words.one);
}
