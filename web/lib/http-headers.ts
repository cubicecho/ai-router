import type { KeyValueRow } from './key-value.ts';

/** An HTTP header name: RFC 9110's token characters. */
const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** What a header value may not hold: a line break would start another header. */
const LINE_BREAK = /[\r\n]/;

/**
 * Checks header rows, name then value, and says what is wrong with the first that fails. A row with neither is the
 * one added and never filled in, and is skipped.
 *
 * @param rows - The rows typed.
 * @returns Such as "Header 2: Name the header.", or undefined when every row is a header.
 */
export function headersError(rows: readonly KeyValueRow[]): string | undefined {
  for (const [index, row] of rows.entries()) {
    const name = row.key.trim();
    const isBlankRow = name === '' && row.value === '';
    if (isBlankRow) {
      continue;
    }
    const sameName = rows.filter((other) => other.key.trim().toLowerCase() === name.toLowerCase());
    let error: string | undefined;
    if (name === '') {
      error = 'Name the header.';
    } else if (!HEADER_NAME_PATTERN.test(name)) {
      error = 'A header name, such as Authorization.';
    } else if (sameName.length > 1) {
      error = 'That header is listed twice.';
    } else if (LINE_BREAK.test(row.value)) {
      error = 'A header value cannot hold a line break.';
    }
    if (error !== undefined) {
      return `Header ${index + 1}: ${error}`;
    }
  }
  return undefined;
}
