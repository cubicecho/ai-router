/** The cache keys of the tasks' queries. */
export const TASKS_QUERY_KEYS = {
  all: ['tasks'] as const,
  /**
   * A space's task list.
   *
   * @param slug - The space's slug.
   * @param isHidingDone - Whether done tasks are left out.
   * @returns The key.
   */
  ofSpace: (slug: string, isHidingDone: boolean) => ['tasks', 'space', slug, isHidingDone] as const,
  /**
   * Every list of a space's tasks, whatever its filter.
   *
   * @param slug - The space's slug.
   * @returns The key.
   */
  ofSpaceAll: (slug: string) => ['tasks', 'space', slug] as const,
  /**
   * One task's page.
   *
   * @param id - The task.
   * @returns The key.
   */
  one: (id: string) => ['tasks', 'one', id] as const,
};
