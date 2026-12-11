/** The cache keys of the servers' queries. */
export const SERVERS_QUERY_KEYS = {
  all: ['servers'] as const,
  /** One server, under `all`, so a change to the list refreshes it too. */
  one: (id: string) => ['servers', id] as const,
  /** What one server offers: apart from `all`, so a try's refresh of the runtimes does not list it again. */
  capabilities: (id: string) => ['server-capabilities', id] as const,
  /** One server's activity, every filter of it under this key. Apart from `all`, as it refreshes on its own clock. */
  activity: (id: string) => ['server-activity', id] as const,
};
