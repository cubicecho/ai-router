/** The cache keys of the workspaces' queries. */
export const WORKSPACES_QUERY_KEYS = {
  all: ['workspaces'] as const,
  /**
   * One workspace's key.
   *
   * @param slug - Its slug.
   * @returns The key.
   */
  bySlug: (slug: string) => ['workspaces', slug] as const,
};
