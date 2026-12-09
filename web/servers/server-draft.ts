import type { KeyValueRow } from '../lib/key-value.ts';

/** How the app reaches a server, as the dialog holds it. */
export type ServerKindValue = 'url' | 'command';

/** The server dialog's fields that are not secrets. */
export interface ServerDraft {
  name: string;
  kind: ServerKindValue;
  url: string;
  command: string;
  /** The arguments, one per line. */
  argsText: string;
}

/** What a create or an update writes. */
export interface ServerValues {
  name: string;
  kind: ServerKindValue;
  url: string | null;
  command: string | null;
  args: string[];
}

/** One sealed name and value, as `setServerEnv` and `setServerHeaders` take them. */
export interface SecretEntry {
  name: string;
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
  if (draft.kind === 'url') {
    return { name, kind: 'url', url: draft.url.trim(), command: null, args: [] };
  }
  return { name, kind: 'command', url: null, command: draft.command.trim(), args: argsFromText(draft.argsText) };
}

/**
 * Turns name and value rows into the entries a secret mutation takes. A row with no name is the one added and never
 * filled in.
 *
 * @param rows - The rows typed.
 * @returns One entry per named row, its name trimmed.
 */
export function secretEntriesOf(rows: readonly KeyValueRow[]): SecretEntry[] {
  return rows.flatMap((row) => {
    const name = row.key.trim();
    return name === '' ? [] : [{ name, value: row.value }];
  });
}

/**
 * The rows a replace starts from: the names already set, each with an empty value, since values are never served.
 *
 * @param names - The names set now.
 * @returns One row per name.
 */
export function rowsOfNames(names: readonly string[]): KeyValueRow[] {
  return names.map((key) => ({ key, value: '' }));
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
