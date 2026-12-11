import type { KeyValueRow } from '../lib/key-value.ts';

/** How the app reaches a server, as the dialog holds it. */
export type ServerKindValue = 'url' | 'command';

/** Whether a server's clients share one instance of it, or each opens its own by session handle. */
export type ServerIsolationValue = 'none' | 'handle';

/** The server dialog's fields that are not secrets. */
export interface ServerDraft {
  name: string;
  kind: ServerKindValue;
  isolation: ServerIsolationValue;
  /** Whether the app starts it at boot, and never stops a command server of it for idleness. */
  keepWarm: boolean;
  url: string;
  command: string;
  /** The arguments, one per line. */
  argsText: string;
}

/** What a create or an update writes. */
export interface ServerValues {
  name: string;
  kind: ServerKindValue;
  isolation: ServerIsolationValue;
  keepWarm: boolean;
  url: string | null;
  command: string | null;
  args: string[];
}

/** One name and its new value, sealed when it is saved. */
export interface NewSecret {
  name: string;
  value: string;
}

/** One entry `setServerEnv` and `setServerHeaders` take: a name with a new value, or one whose stored value stays. */
export type SecretEntry = NewSecret | { name: string; keep: true };

/** What a save does to a value already stored. */
export const SecretAction = {
  /** Leaves it as it is stored, unread. */
  Keep: 'keep',
  /** Seals the value typed in its place. */
  Replace: 'replace',
  /** Takes the name off. */
  Remove: 'remove',
} as const;
export type SecretAction = (typeof SecretAction)[keyof typeof SecretAction];

/** A name already stored, as the dialog edits it. Its value is never served, so `value` is only ever a new one. */
export interface StoredSecret {
  name: string;
  action: SecretAction;
  /** The new value, while `action` is replace. */
  value: string;
}

/**
 * Reads the arguments box.
 *
 * @param text - One argument per line.
 * @returns Each line that is not blank, trimmed.
 */
export function argsFromText(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/**
 * Writes a server's arguments into the box.
 *
 * @param args - The `args` column: a list of strings, as the server stores it.
 * @returns One per line; anything that is not a list of strings is empty.
 */
export function textFromArgs(args: unknown): string {
  if (!Array.isArray(args)) {
    return '';
  }
  return args.filter((arg): arg is string => typeof arg === 'string').join('\n');
}

/**
 * Turns the dialog's fields into what is saved. The other kind's fields are cleared, so a server never keeps a URL
 * it no longer dials.
 *
 * @param draft - The fields as typed.
 * @returns The row's values.
 */
export function serverValuesOf(draft: ServerDraft): ServerValues {
  const name = draft.name.trim();
  const { isolation, keepWarm } = draft;
  if (draft.kind === 'url') {
    return { name, kind: 'url', isolation, keepWarm, url: draft.url.trim(), command: null, args: [] };
  }
  return {
    name,
    kind: 'command',
    isolation,
    keepWarm,
    url: null,
    command: draft.command.trim(),
    args: argsFromText(draft.argsText),
  };
}

/**
 * Turns name and value rows into the entries a secret mutation takes. A row with no name is the one added and never
 * filled in.
 *
 * @param rows - The rows typed.
 * @returns One entry per named row, its name trimmed.
 */
export function secretEntriesOf(rows: readonly KeyValueRow[]): NewSecret[] {
  return rows.flatMap((row) => {
    const name = row.key.trim();
    return name === '' ? [] : [{ name, value: row.value }];
  });
}

/**
 * The stored names as an edit starts from them: every one kept.
 *
 * @param names - The names stored now.
 * @returns One kept entry per name.
 */
export function storedSecretsOf(names: readonly string[]): StoredSecret[] {
  return names.map((name) => ({ name, action: SecretAction.Keep, value: '' }));
}

/**
 * What a save sends for a server's secrets: each stored name kept or replaced, none of the removed ones, then the
 * names added.
 *
 * @param stored - The stored names, as edited.
 * @param added - The rows added.
 * @returns The entries, or null when nothing changed and nothing needs writing.
 */
export function secretEntriesFrom(
  stored: readonly StoredSecret[],
  added: readonly KeyValueRow[],
): SecretEntry[] | null {
  const newEntries = secretEntriesOf(added);
  const isUnchanged = newEntries.length === 0 && stored.every((secret) => secret.action === SecretAction.Keep);
  if (isUnchanged) {
    return null;
  }
  const storedEntries = stored.flatMap((secret): SecretEntry[] => {
    if (secret.action === SecretAction.Remove) {
      return [];
    }
    return secret.action === SecretAction.Keep
      ? [{ name: secret.name, keep: true }]
      : [{ name: secret.name, value: secret.value }];
  });
  return [...storedEntries, ...newEntries];
}

/**
 * Says which stored name is being replaced with nothing.
 *
 * @param stored - The stored names, as edited.
 * @param what - What one is: "header", "variable".
 * @returns Such as "Give the variable API_TOKEN a new value.", or undefined.
 */
export function storedSecretsError(stored: readonly StoredSecret[], what: string): string | undefined {
  const empty = stored.find((secret) => secret.action === SecretAction.Replace && secret.value === '');
  return empty === undefined ? undefined : `Give the ${what} ${empty.name} a new value, or keep the stored one.`;
}

/**
 * Says which added name is already stored, since a stored one is replaced where it is listed.
 *
 * @param added - The rows added.
 * @param stored - The stored names.
 * @param what - What one is: "header", "variable".
 * @returns Such as "API_TOKEN is stored already: replace it above.", or undefined.
 */
export function addedTwiceError(
  added: readonly KeyValueRow[],
  stored: readonly StoredSecret[],
  what: string,
): string | undefined {
  const names = new Set(stored.map((secret) => secret.name.toLowerCase()));
  const twice = added.find((row) => names.has(row.key.trim().toLowerCase()));
  return twice === undefined ? undefined : `The ${what} ${twice.key.trim()} is stored already: replace it above.`;
}

/**
 * Says which rows still need a value.
 *
 * @param rows - The rows typed.
 * @param what - What a row is: "header", "variable".
 * @returns Such as "Give API_TOKEN a value.", or undefined when every named row has one.
 */
export function missingValueError(rows: readonly KeyValueRow[], what: string): string | undefined {
  const empty = rows.find((row) => row.key.trim() !== '' && row.value === '');
  return empty === undefined ? undefined : `Give the ${what} ${empty.key.trim()} a value.`;
}
