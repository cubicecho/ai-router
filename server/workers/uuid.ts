/** A UUID, in any version, as Postgres reads one. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether a string is a UUID, so a door can answer 404 for an id no row could have instead of letting Postgres refuse it.
 *
 * @param value - The string.
 * @returns True for a UUID.
 */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}
