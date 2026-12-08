/** The cache keys of the spaces' queries. */
export const SPACES_QUERY_KEYS = {
  all: ['spaces'] as const,
  /**
   * One space's key.
   *
   * @param slug - Its slug.
   * @returns The key.
   */
  bySlug: (slug: string) => ['spaces', slug] as const,
};
