// The words of an MCP server, as stored and served.

/** How the app reaches a server. */
export const ServerKind = {
  /** Over HTTP, at its URL. */
  Url: 'url',
  /** A command the app starts, spoken to over stdio. */
  Command: 'command',
} as const;
export type ServerKind = (typeof ServerKind)[keyof typeof ServerKind];

/** Whether every client of a workspace shares one instance of a server, or each opens its own by session handle. */
export const ServerIsolation = {
  /** One instance, shared by every request and workspace. */
  None: 'none',
  /**
   * An instance per session handle: `<server>__open_session` starts one, and every other tool of the server takes the
   * handle as `session_handle`.
   */
  Handle: 'handle',
} as const;
export type ServerIsolation = (typeof ServerIsolation)[keyof typeof ServerIsolation];
