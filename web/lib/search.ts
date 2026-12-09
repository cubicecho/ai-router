// A list's search, kept in the URL as `?q=` so a filtered list can be linked to and survives a reload.

/** What a searchable list's route keeps in its URL. */
export interface ListSearch {
  /** What the list is filtered by; left out for every row. */
  q?: string;
}

/**
 * Reads a list's search from the URL, for a route's `validateSearch`.
 *
 * @param search - The URL's search params, as the router parsed them.
 * @returns `q` when it is a string that is not empty.
 */
export function listSearchOf(search: Record<string, unknown>): ListSearch {
  const { q } = search;
  return typeof q === 'string' && q !== '' ? { q } : {};
}

/**
 * Whether a row matches a search: every word of it is in one of the row's fields, whatever its case.
 *
 * @param query - What was typed.
 * @param fields - The row's words: its name, its address, what it serves.
 * @returns true for an empty search, or one whose every word some field holds.
 */
export function matchesSearch(query: string, fields: readonly (string | null | undefined)[]): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = fields
    .filter((field) => typeof field === 'string')
    .join('\n')
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
}
