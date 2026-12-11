import { badInput } from '@cubicecho/server-kit/graphql';
import { parse } from 'graphql';
import type { SealedEntries, SecretBox } from '../secrets/secret-box.ts';

// Sealed name and value records written over GraphQL: a server's env and headers, a provider's headers. A write
// replaces the record, giving each name a new value or keeping the one stored, unread.

/** `SecretEntryInput`, which every mutation that writes sealed entries takes. Added once, before the concepts. */
export const SECRET_ENTRY_SDL = parse(`
  """
  A name and its value, sealed at rest; the value is never served. Give a new value, or keep the one stored under the
  name.
  """
  input SecretEntryInput {
    name: String!
    "The new value. Left out only with keep."
    value: String
    "Keeps the value stored under this name, unread. The name must have one."
    keep: Boolean = false
  }
`);

/** One entry of `SecretEntryInput`. */
export interface SecretEntry {
  name: string;
  value?: string | null;
  keep?: boolean | null;
}

/**
 * The sealed entries a write leaves: each kept name with the value stored under it, still sealed and never opened, and
 * each other name with its new value sealed. A name left out is gone.
 *
 * @param box - Seals the new values.
 * @param stored - What the column holds now.
 * @param entries - What the write gives.
 * @returns The column's new value.
 * @throws BAD_USER_INPUT for a kept name with nothing stored, or a name with neither a value nor keep.
 */
export function sealedAfter(box: SecretBox, stored: SealedEntries, entries: readonly SecretEntry[]): SealedEntries {
  const next: SealedEntries = {};
  for (const { name, value, keep } of entries) {
    const storedValue = stored[name];
    if (keep === true) {
      if (storedValue === undefined) {
        throw badInput(`${name} has no stored value to keep: give it one.`);
      }
      next[name] = storedValue;
      continue;
    }
    if (value == null) {
      throw badInput(`${name} needs a value, or keep to leave the stored one.`);
    }
    next[name] = box.seal(value);
  }
  return next;
}
