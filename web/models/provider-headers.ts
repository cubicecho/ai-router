import { type KeyValueRow, rowsToRecord } from '@/lib/key-value';

/**
 * Turns header rows into the record a provider is saved with.
 *
 * @param rows - The rows typed.
 * @returns Each named row's value, trimmed; a row with no name is dropped.
 */
export function headersOf(rows: readonly KeyValueRow[]): Record<string, string> {
  return rowsToRecord(rows.map((row) => ({ key: row.key, value: row.value.trim() })));
}
