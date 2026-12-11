/** The cache keys of the pools' queries. */
export const POOLS_QUERY_KEYS = {
  all: ['pools'] as const,
  list: ['pools', 'list'] as const,
  /**
   * What one pool's targets have in flight now.
   *
   * @param name - The pool's name.
   * @returns The key.
   */
  load: (name: string) => ['pools', 'load', name] as const,
};
