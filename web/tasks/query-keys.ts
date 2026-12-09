/** The cache keys of the tasks' queries. */
export const TASKS_QUERY_KEYS = {
  all: ['tasks'] as const,
  /**
   * A workspace's task list.
   *
   * @param slug - The workspace's slug.
   * @param isHidingDone - Whether done tasks are left out.
   * @returns The key.
   */
  ofWorkspace: (slug: string, isHidingDone: boolean) => ['tasks', 'workspace', slug, isHidingDone] as const,
  /**
   * Every list of a workspace's tasks, whatever its filter.
   *
   * @param slug - The workspace's slug.
   * @returns The key.
   */
  ofWorkspaceAll: (slug: string) => ['tasks', 'workspace', slug] as const,
  /**
   * One task's page.
   *
   * @param id - The task.
   * @returns The key.
   */
  one: (id: string) => ['tasks', 'one', id] as const,
};
