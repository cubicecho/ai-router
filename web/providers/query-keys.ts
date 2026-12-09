/** The cache keys of the providers' queries. */
export const PROVIDERS_QUERY_KEYS = {
  all: ['providers'] as const,
  list: ['providers', 'list'] as const,
  /**
   * What one provider answered when asked for its models.
   *
   * @param id - The provider's id.
   * @returns The key.
   */
  test: (id: string) => ['providers', 'test', id] as const,
};
