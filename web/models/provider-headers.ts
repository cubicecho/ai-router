import { duplicateKeys, type KeyValueRow, rowsToRecord } from '@/lib/key-value';

/**
 * Checks a provider's header rows: each has a name, and no name is used twice. A row with neither name nor value is
 * the one added and never filled in, and is skipped.
 *
 * @param rows - The rows typed.
 * @returns Such as "Header 2 has no name.", or undefined when every row is a header.
 */
export function headerRowsError(rows: readonly KeyValueRow[]): string | undefined {
  for (const [index, row] of rows.entries()) {
    if (row.key.trim() === '' && row.value.trim() !== '') {
      return `Header ${index + 1} has no name.`;
    }
  }
  const [repeated] = duplicateKeys(rows);
  return repeated === undefined ? undefined : `${repeated} is listed twice; each header is sent once.`;
}

/**
 * Turns header rows into the record a provider is saved with.
 *
 * @param rows - The rows typed.
 * @returns Each named row's value, trimmed; a row with no name is dropped.
 */
export function headersOf(rows: readonly KeyValueRow[]): Record<string, string> {
  return rowsToRecord(rows.map((row) => ({ key: row.key, value: row.value.trim() })));
}
