// The words of an MCP server, as stored and served.

/** How the app reaches a server. */
export const ServerKind = {
  /** Over HTTP, at its URL. */
  Url: 'url',
  /** A command the app starts, spoken to over stdio. */
  Command: 'command',
  /** The app's own, served in-process by the tools door: the `agents` server. Made by every start, never edited. */
  Builtin: 'builtin',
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

/** What a server is doing in the app's pool now. Computed, never stored. */
export const ServerState = {
  /** Not connected: never needed yet, stopped for idleness, or restarted and not needed since. */
  Stopped: 'stopped',
  /** Connecting: a command's child starting, or a url's handshake. */
  Starting: 'starting',
  /** Connected and offering its tools. */
  Running: 'running',
  /** Its last connect failed or its child crashed; a later request tries again. */
  Error: 'error',
} as const;
export type ServerState = (typeof ServerState)[keyof typeof ServerState];

/** The MCP method of a call a server's activity log records. */
export const ActivityMethod = {
  /** A tool called. */
  ToolsCall: 'tools/call',
  /** A resource read. */
  ResourcesRead: 'resources/read',
  /** A prompt got. */
  PromptsGet: 'prompts/get',
  /** An argument of a prompt or a template completed. */
  CompletionComplete: 'completion/complete',
} as const;
export type ActivityMethod = (typeof ActivityMethod)[keyof typeof ActivityMethod];

/** Where a call a server's activity log records came from. */
export const ActivityVia = {
  /** A client of a workspace's `/mcp/w/<workspace>`, a run's agent among them. */
  Workspace: 'workspace',
  /** A try by hand from the server's page. */
  Try: 'try',
} as const;
export type ActivityVia = (typeof ActivityVia)[keyof typeof ActivityVia];
