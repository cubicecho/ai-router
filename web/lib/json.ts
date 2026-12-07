// Readers for JSON the upstreams serve as plain values: each checks what it takes and drops what it doesn't know.
import { isRecord } from './is-record.ts';

/**
 * Reads a JSON value as an object.
 *
 * @param value - Anything.
 * @returns It when it is a plain object; otherwise an empty one.
 */
export function recordOf(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

/**
 * Reads a JSON value as a list of strings.
 *
 * @param value - Anything.
 * @returns The strings in it, in order, or `[]` when it is no list.
 */
export function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/**
 * Reads a JSON value as an object of strings: env vars, headers.
 *
 * @param value - Anything.
 * @returns Its string values by name; anything else is dropped.
 */
export function stringRecordOf(value: unknown): Record<string, string> {
  return Object.fromEntries(
    Object.entries(recordOf(value)).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}
